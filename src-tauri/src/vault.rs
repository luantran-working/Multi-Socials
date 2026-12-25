//! App password, encrypted backups, and Windows-bound secrets.

use argon2::Argon2;
use chacha20poly1305::{
    aead::{Aead, KeyInit},
    ChaCha20Poly1305,
};
use serde::{Deserialize, Serialize};
use windows::Win32::{
    Foundation::{LocalFree, HLOCAL},
    Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    },
};

pub const MIN_PASSWORD: usize = 6;

pub fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn from_hex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 || !text.is_ascii() {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok())
        .collect()
}

fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|e| format!("Windows không tạo được số ngẫu nhiên: {e}"))?;
    Ok(bytes)
}

/// Argon2id with the crate's defaults (19 MiB, 2 passes).
fn derive(password: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let mut key = [0; 32];
    Argon2::default()
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| format!("Không xử lý được mật khẩu: {e}"))?;
    Ok(key)
}

pub fn check_length(password: &str) -> Result<(), String> {
    if password.chars().count() < MIN_PASSWORD {
        return Err(format!("Mật khẩu cần ít nhất {MIN_PASSWORD} ký tự"));
    }
    Ok(())
}

#[derive(Serialize, Deserialize, Clone)]
pub struct PasswordHash {
    salt: String,
    hash: String,
}

impl PasswordHash {
    pub fn new(password: &str) -> Result<Self, String> {
        check_length(password)?;
        let salt = random::<16>()?;
        Ok(Self {
            salt: to_hex(&salt),
            hash: to_hex(&derive(password, &salt)?),
        })
    }

    pub fn matches(&self, password: &str) -> bool {
        let (Some(salt), Some(want)) = (from_hex(&self.salt), from_hex(&self.hash)) else {
            return false;
        };
        let Ok(got) = derive(password, &salt) else {
            return false;
        };
        want.len() == got.len() && want.iter().zip(got).fold(0, |d, (a, b)| d | (a ^ b)) == 0
    }
}

#[derive(Serialize, Deserialize)]
struct Sealed {
    app: String,
    version: u32,
    salt: String,
    nonce: String,
    data: String,
}

const APP: &str = "multi-socials-backup";

pub fn seal(plain: &[u8], password: &str) -> Result<Vec<u8>, String> {
    check_length(password)?;
    let salt = random::<16>()?;
    let nonce = random::<12>()?;
    let data = ChaCha20Poly1305::new(&derive(password, &salt)?.into())
        .encrypt(&nonce.into(), plain)
        .map_err(|_| "Không mã hóa được bản sao lưu".to_string())?;
    serde_json::to_vec(&Sealed {
        app: APP.into(),
        version: 1,
        salt: to_hex(&salt),
        nonce: to_hex(&nonce),
        data: to_hex(&data),
    })
    .map_err(|e| e.to_string())
}

pub fn unseal(file: &[u8], password: &str) -> Result<Vec<u8>, String> {
    let not_ours = || "Đây không phải bản sao lưu của Multi-Socials".to_string();
    let sealed: Sealed = serde_json::from_slice(file).map_err(|_| not_ours())?;
    if sealed.app != APP {
        return Err(not_ours());
    }
    if sealed.version != 1 {
        return Err("Bản sao lưu được tạo bởi phiên bản mới hơn. Hãy cập nhật app".into());
    }
    let salt = from_hex(&sealed.salt).ok_or_else(not_ours)?;
    let nonce: [u8; 12] = from_hex(&sealed.nonce)
        .and_then(|n| n.try_into().ok())
        .ok_or_else(not_ours)?;
    let data = from_hex(&sealed.data).ok_or_else(not_ours)?;
    ChaCha20Poly1305::new(&derive(password, &salt)?.into())
        .decrypt(&nonce.into(), data.as_slice())
        .map_err(|_| "Sai mật khẩu, hoặc file sao lưu đã bị hỏng".into())
}

/// Encrypts with a key only this Windows user on this PC has.
pub fn protect(secret: &str) -> Result<String, String> {
    if secret.is_empty() {
        return Ok(String::new());
    }
    dpapi(secret.as_bytes(), true)
        .map(|b| to_hex(&b))
        .map_err(|e| format!("Windows không mã hóa được mật khẩu: {e}"))
}

pub fn unprotect(stored: &str) -> Result<String, String> {
    if stored.is_empty() {
        return Ok(String::new());
    }
    from_hex(stored)
        .and_then(|b| dpapi(&b, false).ok())
        .and_then(|b| String::from_utf8(b).ok())
        .ok_or_else(|| "Không đọc được mật khẩu proxy đã lưu. Hãy nhập lại".into())
}

/// The same for raw bytes.
pub fn dpapi(input: &[u8], encrypt: bool) -> windows::core::Result<Vec<u8>> {
    let source = CRYPT_INTEGER_BLOB {
        cbData: input.len() as u32,
        pbData: input.as_ptr() as *mut u8,
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        if encrypt {
            CryptProtectData(&source, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)?;
        } else {
            CryptUnprotectData(&source, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)?;
        }
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(Some(HLOCAL(out.pbData as _)));
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_check() {
        let hash = PasswordHash::new("mật khẩu 1").unwrap();
        assert!(hash.matches("mật khẩu 1"));
        assert!(!hash.matches("mật khẩu 2"));
        assert!(PasswordHash::new("ngắn").is_err());
    }

    #[test]
    fn backup_needs_the_right_password_and_an_intact_file() {
        let file = seal(b"du lieu bi mat", "dung-mat-khau").unwrap();
        assert!(!String::from_utf8_lossy(&file).contains("bi mat"));
        assert_eq!(unseal(&file, "dung-mat-khau").unwrap(), b"du lieu bi mat");
        assert!(unseal(&file, "sai-mat-khau").is_err());
        let mut broken: serde_json::Value = serde_json::from_slice(&file).unwrap();
        let data = broken["data"].as_str().unwrap().to_string();
        let flipped = if data.starts_with('0') { "1" } else { "0" };
        broken["data"] = format!("{flipped}{}", &data[1..]).into();
        assert!(unseal(&serde_json::to_vec(&broken).unwrap(), "dung-mat-khau").is_err());
        assert!(unseal(b"{}", "dung-mat-khau").is_err());
    }

    #[test]
    fn windows_secret_round_trip() {
        let stored = protect("p@ss").unwrap();
        assert!(!stored.contains("p@ss"));
        assert_eq!(unprotect(&stored).unwrap(), "p@ss");
        assert_eq!(unprotect("").unwrap(), "");
        assert!(unprotect("zz").is_err());
    }
}
