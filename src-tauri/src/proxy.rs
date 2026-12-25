//! Per-account proxies.
//!
//! Chromium cannot authenticate to SOCKS5 proxies, so those go through a small
//! relay on localhost that signs in and then passes bytes through untouched.

use crate::vault;
use serde::{Deserialize, Deserializer, Serialize};
use std::{
    io::{self, Read, Write},
    net::{Ipv4Addr, Shutdown, TcpListener, TcpStream, ToSocketAddrs},
    thread,
    time::Duration,
};

const TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Scheme {
    Http,
    Socks5,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
pub struct Proxy {
    pub scheme: Scheme,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub user: String,
    /// Encrypted for this Windows user, see `vault::protect`.
    #[serde(default)]
    pub secret: String,
}

/// What the edit form sends. No password means "keep the saved one".
#[derive(Deserialize)]
pub struct ProxyInput {
    scheme: Scheme,
    host: String,
    port: u16,
    #[serde(default)]
    user: String,
    password: Option<String>,
}

impl Proxy {
    /// Strict, because host and port become part of a command line.
    pub fn new(scheme: Scheme, host: &str, port: u16, user: &str, secret: String) -> Result<Self, String> {
        let host = host.trim();
        let clean = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '-');
        if host.is_empty() || !host.chars().all(clean) {
            return Err("Địa chỉ proxy không hợp lệ. Ví dụ đúng: 103.1.2.3 hoặc proxy.vidu.com".into());
        }
        if port == 0 {
            return Err("Cổng proxy phải từ 1 đến 65535".into());
        }
        if user.len() > 255 {
            return Err("Tên đăng nhập proxy quá dài".into());
        }
        Ok(Self {
            scheme,
            host: host.to_ascii_lowercase(),
            port,
            user: user.trim().into(),
            secret,
        })
    }

    pub fn from_input(input: ProxyInput, saved: Option<&Proxy>) -> Result<Self, String> {
        let secret = match input.password {
            Some(p) if p.len() > 255 => return Err("Mật khẩu proxy quá dài".into()),
            Some(p) => vault::protect(&p)?,
            None => saved.map(|p| p.secret.clone()).unwrap_or_default(),
        };
        Self::new(input.scheme, &input.host, input.port, &input.user, secret)
    }

    pub fn password(&self) -> Result<String, String> {
        vault::unprotect(&self.secret)
    }

    pub fn server(&self) -> String {
        let scheme = match self.scheme {
            Scheme::Http => "http",
            Scheme::Socks5 => "socks5",
        };
        format!("{scheme}://{}:{}", self.host, self.port)
    }

    pub fn needs_relay(&self) -> bool {
        self.scheme == Scheme::Socks5 && !self.user.is_empty()
    }
}

/// Also accepts the prototype's `scheme://host:port` text.
pub fn from_stored<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Proxy>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Stored {
        Now(Proxy),
        Text(String),
        None,
    }
    Ok(match Stored::deserialize(d)? {
        Stored::Now(p) => Some(p),
        Stored::Text(t) if !t.is_empty() => {
            let parse = || {
                let (scheme, rest) = t.split_once("://")?;
                let (host, port) = rest.rsplit_once(':')?;
                let scheme = if scheme == "http" { Scheme::Http } else { Scheme::Socks5 };
                Proxy::new(scheme, host, port.parse().ok()?, "", String::new()).ok()
            };
            // Never fall back to a direct connection silently.
            Some(parse().ok_or_else(|| serde::de::Error::custom("bad proxy"))?)
        }
        _ => None,
    })
}

/// Asks a public service which address it sees when reached through `proxy`.
pub fn check(proxy: &Proxy) -> Result<String, String> {
    let password = proxy.password()?;
    let via = if proxy.needs_relay() {
        format!("socks5://127.0.0.1:{}", start_relay(proxy)?)
    } else if proxy.user.is_empty() {
        proxy.server()
    } else {
        let (scheme, rest) = proxy.server().split_once("://").map(|(a, b)| (a.to_string(), b.to_string())).unwrap_or_default();
        format!("{scheme}://{}:{}@{rest}", encode(&proxy.user), encode(&password))
    };
    let tls = ureq::tls::TlsConfig::builder()
        .provider(ureq::tls::TlsProvider::NativeTls)
        .root_certs(ureq::tls::RootCerts::PlatformVerifier)
        .build();
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(Some(ureq::Proxy::new(&via).map_err(|e| format!("Proxy không dùng được: {e}"))?))
        .tls_config(tls)
        .timeout_global(Some(TIMEOUT))
        .build()
        .into();
    let ip = agent
        .get("https://api.ipify.org")
        .call()
        .and_then(|mut r| r.body_mut().read_to_string())
        .map_err(|e| format!("Không kết nối được qua proxy: {e}"))?;
    let ip = ip.trim();
    ip.parse::<std::net::IpAddr>()
        .map(|ip| ip.to_string())
        .map_err(|_| "Proxy trả về dữ liệu lạ, không phải địa chỉ IP".into())
}

fn encode(text: &str) -> String {
    text.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

/// Starts a relay for the app's lifetime and returns its localhost port.
pub fn start_relay(proxy: &Proxy) -> Result<u16, String> {
    let password = proxy.password()?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .map_err(|e| format!("Không mở được cổng trung gian cho proxy: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let proxy = proxy.clone();
    thread::spawn(move || {
        for client in listener.incoming().flatten() {
            let (proxy, password) = (proxy.clone(), password.clone());
            thread::spawn(move || {
                // A failure closes the connection; the page then shows an error.
                let _ = relay(client, &proxy, &password);
            });
        }
    });
    Ok(port)
}

fn relay(mut client: TcpStream, proxy: &Proxy, password: &str) -> io::Result<()> {
    client.set_read_timeout(Some(TIMEOUT))?;
    let mut head = [0; 2];
    client.read_exact(&mut head)?;
    if head[0] != 5 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    client.read_exact(&mut vec![0; head[1] as usize])?;

    let mut upstream = connect(&proxy.host, proxy.port)?;
    upstream.set_read_timeout(Some(TIMEOUT))?;
    sign_in(&mut upstream, &proxy.user, password)?;
    client.write_all(&[5, 0])?;

    // Everything after the greeting, including the browser's own CONNECT
    // request, is passed through as is.
    client.set_read_timeout(None)?;
    upstream.set_read_timeout(None)?;
    let (mut from_client, mut to_upstream) = (client.try_clone()?, upstream.try_clone()?);
    let up = thread::spawn(move || {
        let _ = io::copy(&mut from_client, &mut to_upstream);
        let _ = to_upstream.shutdown(Shutdown::Write);
    });
    let _ = io::copy(&mut upstream, &mut client);
    // The far side is done; unblock the other direction too.
    let _ = client.shutdown(Shutdown::Both);
    let _ = upstream.shutdown(Shutdown::Both);
    let _ = up.join();
    Ok(())
}

fn connect(host: &str, port: u16) -> io::Result<TcpStream> {
    let mut last = io::Error::from(io::ErrorKind::NotFound);
    for addr in (host, port).to_socket_addrs()? {
        match TcpStream::connect_timeout(&addr, TIMEOUT) {
            Ok(s) => return Ok(s),
            Err(e) => last = e,
        }
    }
    Err(last)
}

/// RFC 1929 username/password sign-in.
fn sign_in(stream: &mut TcpStream, user: &str, password: &str) -> io::Result<()> {
    let denied = || io::Error::from(io::ErrorKind::PermissionDenied);
    stream.write_all(&[5, 2, 0, 2])?;
    let mut reply = [0; 2];
    stream.read_exact(&mut reply)?;
    match reply {
        [5, 0] => return Ok(()),
        [5, 2] => {}
        _ => return Err(denied()),
    }
    let mut message = vec![1, user.len() as u8];
    message.extend_from_slice(user.as_bytes());
    message.push(password.len() as u8);
    message.extend_from_slice(password.as_bytes());
    stream.write_all(&message)?;
    stream.read_exact(&mut reply)?;
    if reply[1] == 0 {
        Ok(())
    } else {
        Err(denied())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn proxy(host: &str, port: u16) -> Result<Proxy, String> {
        Proxy::new(Scheme::Http, host, port, "", String::new())
    }

    #[test]
    fn accepts_only_clean_hosts() {
        assert_eq!(proxy(" 10.0.0.1 ", 8080).unwrap().server(), "http://10.0.0.1:8080");
        for bad in ["", "a b", "a --no-sandbox", "a/b", "u:p@h", "a\"b"] {
            assert!(proxy(bad, 1).is_err(), "{bad}");
        }
        assert!(proxy("a", 0).is_err());
    }

    /// Fake SOCKS5 server that wants u/p, then echoes.
    fn echo_server() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            for mut s in listener.incoming().flatten() {
                thread::spawn(move || {
                    let mut b = [0; 4];
                    s.read_exact(&mut b).unwrap();
                    s.write_all(&[5, 2]).unwrap();
                    let mut auth = [0; 5];
                    s.read_exact(&mut auth).unwrap();
                    let ok = auth == [1, 1, b'u', 1, b'p'];
                    s.write_all(&[1, !ok as u8]).unwrap();
                    if ok {
                        let mut out = s.try_clone().unwrap();
                        let _ = io::copy(&mut s, &mut out);
                    }
                });
            }
        });
        port
    }

    fn through_relay(password: &str) -> io::Result<Vec<u8>> {
        let secret = vault::protect(password).unwrap();
        let p = Proxy::new(Scheme::Socks5, "127.0.0.1", echo_server(), "u", secret).unwrap();
        let mut c = TcpStream::connect(("127.0.0.1", start_relay(&p).unwrap()))?;
        c.write_all(&[5, 1, 0])?;
        let mut hello = [0; 2];
        c.read_exact(&mut hello)?;
        assert_eq!(hello, [5, 0]);
        c.write_all(b"xin chao")?;
        c.shutdown(Shutdown::Write)?;
        let mut back = Vec::new();
        c.read_to_end(&mut back)?;
        Ok(back)
    }

    #[test]
    fn relay_signs_in_and_passes_bytes() {
        assert_eq!(through_relay("p").unwrap(), b"xin chao");
        assert!(through_relay("x").is_err());
    }
}
