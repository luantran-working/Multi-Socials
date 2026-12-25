// Acceptance run against the real app window.
//   npm run harness:build && npm run harness [-- launches,resize,...]
// Uses its own data folder under harness/out; never touches real accounts.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { build } from "vite";

const ROOT = path.resolve(import.meta.dirname, "..");
const EXE = path.join(ROOT, "src-tauri/target/release/multi-socials-harness.exe");
const OUT = path.join(ROOT, "harness/out");
const PORT = 9400;
// The harness build points the updater at this port (tauri.harness.json);
// it is outside the DevTools range 9400-9410 used by the UI and account webviews.
const UPDATE_PORT = 9412;
const SIDEBAR = 264;
const RAIL = 64;
const HEADER = 34;
const FRAME = 2;
const GAP = 6;
const APP_ID = "vn.multisocials.harness";
const COLORS = ["c02020", "2040c0", "208040", "a06000", "7020a0", "008080", "604020", "c04080", "505050"];

const only = process.argv[2]?.split(",");
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

// ---------- local site and proxies ----------
const hits = [];
const page = (via, query) => `<!doctype html><title>site</title>
<body data-via="${via}" style="margin:0;background:#${query.get("c") ?? "444444"}"><input id=i></body>`;
const listen = (server) =>
  new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server.address().port)));

const site = http.createServer((req, res) => {
  hits.push(req.url);
  if (req.url === "/editor.js") {
    res.setHeader("content-type", "text/javascript");
    return res.end(readFileSync(path.join(OUT, "editor/editor.js")));
  }
  if (req.url === "/sw.js") {
    res.setHeader("content-type", "text/javascript");
    return res.end("addEventListener('install', () => skipWaiting()); addEventListener('activate', (e) => e.waitUntil(clients.claim()));");
  }
  res.setHeader("content-type", "text/html");
  if (req.url === "/editor")
    return res.end(`<!doctype html><title>chat</title><body><div id=chat contenteditable style="min-height:80px;white-space:pre-wrap"></div>
<textarea id=area onkeydown="if(event.key==='Enter')window.sent++"></textarea><input id=pw type=password><script type=module src=/editor.js></script>`);
  if (req.url === "/login")
    return res.end(`<!doctype html><title>login</title><body data-via=login><form action="/done" method=post><input name=user autocomplete=username><input name=pw type=password autocomplete=current-password><button>Vào</button></form>`);
  res.end(page("direct", new URL(req.url, "http://x").searchParams));
});

/** With `auth` the proxy wants that Proxy-Authorization header. */
function makeProxy(name, auth) {
  const proxy = { seen: [], logins: [], siteLogins: [], asked: 0 };
  const refuse = (req) => {
    if (!auth) return false;
    proxy.logins.push(req.headers["proxy-authorization"]);
    return req.headers["proxy-authorization"] !== auth;
  };
  const challenge = 'Proxy-Authenticate: Basic realm="proxy"';
  proxy.server = http.createServer((req, res) => {
    if (refuse(req)) {
      res.writeHead(407, { "proxy-authenticate": 'Basic realm="proxy"' });
      return res.end();
    }
    proxy.seen.push(req.url);
    if (req.url.endsWith("/ask-login")) {
      proxy.asked++;
      if (req.headers.authorization) proxy.siteLogins.push(req.headers.authorization);
      res.writeHead(401, { "www-authenticate": 'Basic realm="site"' });
      return res.end();
    }
    res.setHeader("content-type", "text/html");
    res.end(page(name, new URL(req.url).searchParams));
  });
  proxy.server.on("connect", (req, client) => {
    if (refuse(req)) return client.end(`HTTP/1.1 407 Proxy Authentication Required\r\n${challenge}\r\n\r\n`);
    proxy.seen.push(req.url);
    const [host, port] = req.url.split(":");
    const upstream = net.connect(+port, host, () => {
      client.write("HTTP/1.1 200 OK\r\n\r\n");
      upstream.pipe(client).pipe(upstream);
    });
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
  });
  return proxy;
}

/** SOCKS5 server that insists on a username and password. */
function makeSocks(user, password) {
  const seen = [];
  const server = net.createServer(async (c) => {
    c.on("error", () => {});
    const data = c[Symbol.asyncIterator]();
    let buffer = Buffer.alloc(0);
    const take = async (n) => {
      while (buffer.length < n) {
        const { value, done } = await data.next();
        if (done) throw new Error("closed");
        buffer = Buffer.concat([buffer, value]);
      }
      const out = buffer.subarray(0, n);
      buffer = buffer.subarray(n);
      return out;
    };
    try {
      await take((await take(2))[1]);
      c.write(Buffer.from([5, 2]));
      const u = (await take((await take(2))[1])).toString();
      const p = (await take((await take(1))[0])).toString();
      const ok = u === user && p === password;
      c.write(Buffer.from([1, ok ? 0 : 1]));
      if (!ok) return c.end();
      const kind = (await take(4))[3];
      const host = kind === 1 ? [...(await take(4))].join(".") : (await take((await take(1))[0])).toString();
      const port = (await take(2)).readUInt16BE();
      seen.push(`${host}:${port}`);
      const up = net.connect(port, host, async () => {
        c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
        up.pipe(c);
        up.write(buffer);
        try {
          for (;;) {
            const { value, done } = await data.next();
            if (done) break;
            up.write(value);
          }
        } catch {}
        up.end();
      });
      up.on("error", () => c.destroy());
    } catch {
      c.destroy();
    }
  });
  return { server, seen };
}

/** Texts of this app's notifications in the Windows notification centre. */
const toastTexts = () =>
  execFileSync("powershell", ["-NoProfile", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8
    $m=[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]
    try { foreach($t in $m::History.GetHistory('${APP_ID}')) { $t.Content.InnerText -replace '\\s+',' ' } } catch {}`], { encoding: "utf8" })
    .split(/\r?\n/).filter(Boolean);

/** Counts visible top-level windows of the app's browser processes. */
const POPUPS = `Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class P { public delegate bool F(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
public static int Count(HashSet<uint> pids) { int n = 0; EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (pids.Contains(p) && IsWindowVisible(h)) n++; return true; }, IntPtr.Zero); return n; } }
"@
$set = New-Object 'System.Collections.Generic.HashSet[uint32]'
Get-CimInstance Win32_Process -Filter "ParentProcessId=$APP" | ForEach-Object { [void]$set.Add([uint32]$_.ProcessId) }
[P]::Count($set)`;

// ---------- app control ----------
async function until(what, fn, ms = 30000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (e) {
      last = e;
    }
    await sleep(150);
  }
  throw new Error(`timed out: ${what}${last ? ` (${last.message})` : ""}`);
}

const targets = async (slot) =>
  (await (await fetch(`http://127.0.0.1:${PORT + Number(slot)}/json/list`)).json()).filter(
    (t) => t.type === "page",
  );

async function cdp(target, method, params = {}) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = () => fail(new Error("devtools socket failed"));
  });
  try {
    return await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(new Error(`${method} timed out`)), 60000);
      ws.onmessage = ({ data }) => {
        const m = JSON.parse(data);
        if (m.id !== 1) return;
        clearTimeout(timer);
        m.error ? fail(new Error(m.error.message)) : ok(m.result);
      };
      ws.send(JSON.stringify({ id: 1, method, params }));
    });
  } finally {
    ws.close();
  }
}

async function evaluate(slot, expression, target) {
  target ??= (await targets(slot))[0];
  if (!target) throw new Error(`no page in slot ${slot}`);
  const r = await cdp(target, "Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (r.exceptionDetails)
    throw new Error(r.exceptionDetails.exception?.description ?? String(r.exceptionDetails.exception?.value));
  return r.result.value;
}

const invoke = (command, args = {}) =>
  evaluate(0, `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`);

const win = (pid, args = []) =>
  JSON.parse(
    execFileSync(
      "powershell",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(ROOT, "harness/window.ps1"), "-AppPid", pid, ...args],
      { encoding: "utf8" },
    ),
  );

const running = new Set();
class Session {
  static async start(name, store, env = {}) {
    const dir = path.join(OUT, "data", name);
    if (store) {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "profiles.json"), JSON.stringify(store));
    }
    const s = new Session();
    s.child = spawn(EXE, { env: { ...process.env, MS_DATA_DIR: dir, MS_DEBUG_PORT: `${PORT}`, ...env } });
    s.exited = new Promise((ok) => s.child.on("exit", ok));
    running.add(s.child);
    s.exited.then(() => running.delete(s.child));
    await until("sidebar", () => evaluate(0, "!!document.querySelector('aside, .lock')"));
    return s;
  }
  get pid() {
    return this.child.pid;
  }
  /** Closes the window the way a user does, so sessions are flushed to disk. */
  async stop() {
    // Not taskkill: it misses the main window when that is minimised.
    win(this.pid, ["-Do", "close"]);
    const done = await Promise.race([this.exited.then(() => true), sleep(10000).then(() => false)]);
    if (!done) {
      execFileSync("taskkill", ["/F", "/T", "/PID", `${this.pid}`], { stdio: "ignore" });
      throw new Error("app did not exit when its window was closed");
    }
    // WebView2 releases its data folder slightly after the app exits.
    await until("devtools ports closed", async () => {
      for (let slot = 0; slot <= 10; slot++)
        if (await targets(slot).then(() => true, () => false)) return false;
      return true;
    });
  }
}

const profile = (id, url, proxy = "", more = {}) => ({ id: `${id}`, name: `Tài khoản ${id}`, url, proxy, color: id - 1, ...more });

/** Same geometry as `cells` in state.rs, written out separately on purpose. */
function expected(n, w, h, rx, ry) {
  if (n > 4) rx = ry = 0.5;
  const parts = (length, k, r) => {
    const room = length - GAP * (k - 1);
    const edges = k === 2 ? [0, Math.round(room * r), room] : Array.from({ length: k + 1 }, (_, i) => (i === k ? room : Math.round((room * i) / k)));
    return edges.slice(1).map((e, i) => [edges[i] + GAP * i, e - edges[i]]);
  };
  const rows = { 1: [1], 2: [2], 3: [2, 1], 4: [2, 2], 5: [3, 2], 6: [3, 3], 7: [3, 2, 2], 8: [3, 3, 2], 9: [3, 3, 3] }[n];
  return parts(h, rows.length, ry).flatMap(([y, ch], i) => parts(w, rows[i], rx).map(([x, cw]) => [x, y, cw, ch]));
}

/** Compares the pixels near the corners and centre of each page. */
async function panesMatch(pid, banner = 0) {
  for (let i = 0; ; i++) {
    try {
      return await samplePanes(pid, banner);
    } catch (e) {
      if (i === 3 || !/GetPixel/.test(e.message)) throw e;
    }
  }
}

async function samplePanes(pid, banner) {
  let { width, height, scale } = win(pid);
  // Someone working at this PC may minimise the test window; bring it back
  // without taking focus. Attempts are limited so an app bug still fails.
  for (let i = 0; width === 0 && i < 3; i++) {
    console.log("note: window was minimised from outside, revealing it");
    ({ width, height, scale } = win(pid, ["-Do", "reveal"]));
  }
  if (width === 0) return { ok: false, detail: "window stays minimised" };
  const { panes, ratioX, ratioY, collapsed } = await invoke("get_state");
  const sidebar = collapsed ? RAIL : SIDEBAR;
  const want = [];
  const points = [];
  expected(panes.length, width / scale - sidebar, height / scale - banner, ratioX, ratioY).forEach(([cx, cy, cw, ch], i) => {
    const x = sidebar + cx + FRAME, y = cy + HEADER, w = cw - 2 * FRAME, h = ch - HEADER - FRAME;
    // The first two rows stay below the test page's input box.
    for (const [px, py] of [[x + 4, y + 40], [x + w - 5, y + 40], [x + w / 2, y + h / 2], [x + 4, y + h - 5], [x + w - 5, y + h - 5]]) {
      points.push(`${Math.round(px * scale)},${Math.round(py * scale)}`);
      want.push(COLORS[panes[i] - 1]);
    }
  });
  const near = (a, b) =>
    [0, 2, 4].every((i) => Math.abs(parseInt(a.substr(i, 2), 16) - parseInt(b.substr(i, 2), 16)) <= 6);
  let got;
  const start = Date.now();
  // Painting is asynchronous; a page that is still wrong after 5s is broken.
  do {
    got = win(pid, ["-Points", points.join(";")]).colors;
    if (got.every((c, i) => near(c, want[i]))) return { ok: true, detail: "" };
  } while (Date.now() - start < 5000);
  return { ok: false, detail: `panes ${panes} got ${got} want ${want}` };
}

// ---------- checks ----------
let sitePort;
const local = (i) => `http://127.0.0.1:${sitePort}/?c=${COLORS[i - 1]}`;
const localStore = (n) => {
  const profiles = Array.from({ length: n }, (_, i) => profile(i + 1, local(i + 1)));
  return { profiles, open: profiles.map((p) => p.id), panes: ["1", "2"].slice(0, n), grid: 2 };
};
const loaded = (slot) => until(`page ${slot}`, () => evaluate(slot, "document.readyState === 'complete' && !!document.body.dataset.via"));

const key = (k, more = {}) =>
  evaluate(0, `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", ${JSON.stringify({ key: k, bubbles: true, cancelable: true, ...more })}))`);
const escape = async () => {
  await key("Escape");
  await sleep(300);
};
/** Types into the UI's focused field the way React notices. */
const type = (text) => evaluate(0, `document.execCommand("insertText", false, ${JSON.stringify(text)})`);

/** Chooses from the open native menu; submenus are given one after the other. */
const pickMenu = (pid, ...names) =>
  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(ROOT, "harness/menu.ps1"), "-AppPid", pid, "-Pick", names.join("|")], { encoding: "utf8" }).trim();

const checks = {
  async actions() {
    const store = localStore(5);
    store.profiles[2].group = store.profiles[3].group = "Shop";
    store.profiles[4].group = "Khách & bạn";
    store.open = ["1", "2"];
    const s = await Session.start("actions", store);
    win(s.pid, ["-Do", "reveal"]);
    await loaded(1);
    await loaded(2);
    const get = () => invoke("get_state");
    const order = async () => (await get()).profiles.map((p) => p.id).join("");
    const rowOf = (name) => `[...document.querySelectorAll(".row")].find((r) => r.querySelector(".name").textContent === ${JSON.stringify(name)})`;
    const heading = (title) => `[...document.querySelectorAll("nav h2")].find((h) => h.textContent === ${JSON.stringify(title)})`;
    const choose = async (element, ...names) => {
      const { x, y } = await evaluate(0, `(({ x, y, width, height }) => ({ x: x + 40, y: y + height / 2 }))(${element}.getBoundingClientRect())`);
      const ui = (await targets(0))[0];
      let picked;
      // Someone using this PC closes the menu by clicking elsewhere.
      for (let i = 0; i < 4 && picked !== "ok"; i++) {
        for (const type of ["mousePressed", "mouseReleased"]) await cdp(ui, "Input.dispatchMouseEvent", { type, x, y, button: "right", clickCount: 1 });
        picked = pickMenu(s.pid, ...names);
      }
      await sleep(700);
      return picked;
    };

    const pinned = await choose(rowOf("Tài khoản 4"), "Ghim lên đầu");
    check("right-click pins an account above all groups", (await order()) === "41235" && (await evaluate(0, "document.querySelector('nav h2').textContent")) === "Đã ghim", `${pinned} ${await order()}`);

    const grouped = await choose(rowOf("Tài khoản 2"), "Chuyển vào nhóm", "Khách && bạn");
    check("right-click moves an account to another group", (await get()).profiles.find((p) => p.id === "2").group === "Khách & bạn", grouped);

    const beside = await choose(rowOf("Tài khoản 3"), "Mở cạnh tài khoản đang xem");
    await loaded(3);
    const three = await get();
    const r1 = await panesMatch(s.pid);
    check("opening beside keeps the others on screen", three.panes.join() === "1,2,3" && three.grid === 4 && r1.ok, `${beside} ${three.panes} ${r1.detail}`);

    const viewed = await choose(heading("Khách & bạn"), "Xem cả 2 tài khoản");
    for (const i of [2, 5]) await loaded(i);
    const two = await get();
    const r2 = await panesMatch(s.pid);
    check("a group is viewed together from its heading", [...two.panes].sort().join() === "2,5" && two.grid === 2 && r2.ok, `${viewed} ${two.panes} ${r2.detail}`);
    await choose(heading("Khách & bạn"), "Đóng cả nhóm");
    const closed = await until("closed", async () => (await get()).open.join() === "1,3" && get(), 10000).catch(get);
    check("a group is closed together", closed.open.join() === "1,3", closed.open.join());

    await choose(rowOf("Tài khoản 1"), "Chi tiết");
    await until("detail", () => evaluate(0, "!!document.querySelector('.account')"), 5000);
    await evaluate(1, "document.title = 'Bảng tin Lan'; document.cookie = 'keep=yes; max-age=86400'");
    const facts = await until("facts", () => evaluate(0, "(t => t.includes('Bảng tin Lan') && t)(document.querySelector('dl').innerText)"), 10000).catch((e) => e.message);
    check("the detail page shows what the account is doing", /RAM đang dùng\s+[1-9]\d* MB/.test(facts) && /ổ đĩa\s+[1-9]\d* MB/.test(facts), facts.replace(/\s+/g, " "));

    await invoke("clear_account", { id: "1", everything: false });
    await loaded(1);
    const kept = await evaluate(1, "document.cookie");
    await invoke("clear_account", { id: "1", everything: true });
    await loaded(1);
    check("clearing the cache keeps the sign-in, clearing the session removes it", kept === "keep=yes" && (await evaluate(1, "document.cookie")) === "", kept);

    await evaluate(0, "[...document.querySelectorAll('.actions-bar button')].find((b) => b.textContent === 'Cho ngủ').click()");
    const nap = await until("asleep", async () => (await get()).asleep.includes("1") && get(), 10000).catch(get);
    check("an account can be put to sleep at once", nap.asleep.join() === "1" && !nap.panes.includes("1"), nap.asleep.join());

    const copied = await choose(rowOf("Tài khoản 1"), "Nhân bản");
    await until("editor", () => evaluate(0, "document.querySelector('.sheet input')?.value === 'Tài khoản 1 (2)'"), 5000).catch(async () => console.log(copied, await evaluate(0, "document.body.innerText"), JSON.stringify(await get())));
    const copy = (await get()).profiles.find((p) => p.name === "Tài khoản 1 (2)");
    check("a copy opens for editing with an id of its own", !!copy && copy.id === "6", `${copied} ${copy?.id}`);

    const before = (await get()).profiles.length;
    await choose(rowOf("Tài khoản 1 (2)"), "Xóa…");
    const asked = await until("question", () => evaluate(0, "!!document.querySelector('[role=alertdialog]')"), 5000).catch(() => false);
    check("deleting from the menu asks first", asked && (await get()).profiles.length === before);
    await evaluate(0, "document.querySelector('[role=alertdialog] .danger').click()");
    await until("deleted", async () => (await get()).profiles.length === before - 1, 10000);

    await evaluate(0, `(async () => {
      const dataTransfer = new DataTransfer();
      const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
      const tick = () => new Promise((ok) => setTimeout(ok, 100));
      const [from, to] = [${rowOf("Tài khoản 4")}, ${rowOf("Tài khoản 3")}];
      fire(from, "dragstart"); await tick(); fire(to, "dragover"); await tick(); fire(to, "drop"); await tick();
    })()`);
    await sleep(500);
    const dropped = (await get()).profiles.find((p) => p.id === "4");
    check("dragging an account out of the pinned ones unpins it", !dropped.pinned && dropped.group === "Shop" && !(await evaluate(0, "document.querySelector('nav').textContent.includes('Đã ghim')")), await order());
    await s.stop();
  },

  async snippets() {
    await build({
      configFile: false, logLevel: "error", root: ROOT,
      build: { outDir: path.join(OUT, "editor"), lib: { entry: path.join(ROOT, "harness/editor.js"), formats: ["es"], fileName: () => "editor.js" } },
      define: { "process.env.NODE_ENV": '"production"' },
    });
    const store = localStore(2);
    store.profiles[0].url = `http://127.0.0.1:${sitePort}/editor`;
    store.snippets = [
      { id: "90", title: "Phí ship", text: "Dạ ship 20k ạ.\nNgoại tỉnh 30k \"nhé\"." },
      { id: "91", title: "Giá sỉ", text: "Sỉ từ 10 cái" },
    ];
    const s = await Session.start("snippets", store);
    await loaded(1);
    await loaded(2);
    await invoke("open_profile", { id: "1" });
    const [ship] = store.snippets;
    const same = (a) => a.replace(/\r/g, "").replace(/\n+/g, "\n") === ship.text;
    const insert = async (focus, query = "phi ship") => {
      await evaluate(1, `document.activeElement.blur(); ${focus}`);
      await key("k", { code: "KeyK", ctrlKey: true, shiftKey: true });
      await until("search", () => evaluate(0, "!!document.activeElement?.closest('.search')"), 5000);
      await sleep(400);
      const covered = win(s.pid, ["-Points", `${SIDEBAR + 100},300`]).colors[0];
      await type(query);
      await sleep(100);
      await key("Enter");
      await sleep(2000);
      return covered;
    };
    await insert("document.querySelector('#chat').focus()");
    const chat = await evaluate(1, "window.draft()");
    check("a saved reply lands in a Lexical chat box, line breaks included", same(chat), JSON.stringify(chat));
    await insert("document.querySelector('#area').focus()");
    const area = await evaluate(1, "document.querySelector('#area').value");
    check("a saved reply lands in a plain text box", area === ship.text, JSON.stringify(area));
    const { overlay, active } = await evaluate(0, "({ overlay: !!document.querySelector('.search'), active: document.querySelector('.pane.active') !== null })");
    check("nothing is sent and the pages come back", (await evaluate(1, "window.sent")) === 0 && !overlay && active, `sent ${await evaluate(1, "window.sent")}`);

    // Falls back to the clipboard. The person at this PC may be using it, so
    // only with text on it, which can be put back.
    const ps = (c) => execFileSync("powershell", ["-NoProfile", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${c}`], { encoding: "utf8" });
    const holds = ps("Add-Type -A System.Windows.Forms; try { $d=[Windows.Forms.Clipboard]::GetDataObject() } catch { 'locked'; exit }; if (!$d -or !$d.GetFormats().Count) {'empty'} elseif ($d.GetDataPresent('UnicodeText') -and !$d.GetDataPresent('HTML Format')) {'text'} else {'other'}").trim();
    if (!["text", "empty"].includes(holds)) console.log(`note: not testing the copy, the clipboard is ${holds}`);
    else {
      const old = path.join(OUT, "clip.txt");
      if (holds === "text") ps(`[IO.File]::WriteAllText('${old}', (Get-Clipboard -Raw))`);
      let copied;
      try {
        await insert("document.querySelector('#pw').focus()");
        copied = ps("Get-Clipboard -Raw").trim();
      } finally {
        ps(holds === "text" ? `Set-Clipboard -Value ([IO.File]::ReadAllText('${old}'))` : "Set-Clipboard -Value $null");
      }
      const told = await evaluate(0, "document.querySelector('.notice.info p')?.textContent");
      const secret = await evaluate(1, "document.querySelector('#pw').value");
      rmSync(old, { force: true });
      check("without a chat box the reply is copied, and never typed into a password", same(copied) && /Ctrl\+V/.test(told) && secret === "", `${JSON.stringify(copied)} ${told}`);
      await evaluate(0, "document.querySelector('.notice button').click()");
    }

    // The same search opens accounts, and typing without accents is enough.
    await key("k", { code: "KeyK", ctrlKey: true });
    await until("search", () => evaluate(0, "!!document.activeElement?.closest('.search')"), 5000);
    await type("tai khoan 2");
    await sleep(100);
    await key("Enter");
    await sleep(800);
    const r = await panesMatch(s.pid).catch(() => ({ ok: false }));
    check("quick search opens an account", (await invoke("get_state")).active === "2", r.detail);

    // Opening an account has to work from any page, as clicking a notification does.
    await evaluate(0, "document.querySelector('.tools .icon:last-child').click()");
    await sleep(500);
    await invoke("open_profile", { id: "1" });
    await sleep(500);
    check("opening an account closes the settings page", !(await evaluate(0, "!!document.querySelector('.sheet')")));
    await s.stop();
  },

  async book() {
    const store = localStore(3);
    const chat = `http://127.0.0.1:${sitePort}/chat/lan?c=${COLORS[1]}`;
    let s = await Session.start("book", store);
    execFileSync("powershell", ["-NoProfile", "-Command", `$m=[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]; try { $m::History.Clear('${APP_ID}') } catch {}`]);
    for (const i of [1, 2, 3]) await loaded(i);
    const click = (sel) => evaluate(0, `document.querySelector(${JSON.stringify(sel)}).click()`);
    const button = (text) => evaluate(0, `[...document.querySelectorAll(".sheet button")].find((b) => b.textContent.trim() === ${JSON.stringify(text)}).click()`);
    const value = (label) => evaluate(0, `document.querySelector('[aria-label="${label}"]').value`);
    const fill = async (label, text) => {
      await evaluate(0, `document.querySelector('[aria-label="${label}"]').select()`);
      await type(text);
    };

    // Saving a customer from the conversation on screen.
    await evaluate(2, `void (location.href = ${JSON.stringify(chat)})`);
    await until("chat", () => evaluate(2, "location.pathname === '/chat/lan' && document.readyState === 'complete'"));
    await evaluate(2, "document.title = '(2) Trần Lan | Facebook'");
    const save = `.pane[aria-label="Tài khoản 2"] [aria-label^="Sổ khách hàng"]`;
    await click(save);
    await until("form", () => evaluate(0, "!!document.querySelector('.sheet')"), 5000);
    const guessed = [await value("Tên khách"), await value("Link cuộc chat")];
    await fill("Số điện thoại", "0900111222");
    await fill("Nhãn", "Khách sỉ, đã cọc, Khách sỉ");
    await button("Thêm khách");
    const { customers } = await until("saved", async () => {
      const b = await invoke("get_book");
      return b.customers.length && b;
    }, 5000);
    const [lan] = customers;
    check("a customer is filled in from the open chat and saved", guessed.join() === `Trần Lan,${chat}` && lan.account === "2" && lan.phone === "0900111222" && lan.tags.join() === "Khách sỉ,đã cọc", JSON.stringify(lan));

    await escape();
    await click(save);
    await sleep(800);
    check("the same chat brings up the saved customer", (await value("Số điện thoại")) === "0900111222");
    await escape();

    // Search opens the conversation in the right account.
    await evaluate(2, `void (location.href = ${JSON.stringify(local(2))})`);
    await sleep(1000);
    await invoke("close_profile", { id: "2" });
    await key("k", { code: "KeyK", ctrlKey: true });
    await until("search", () => evaluate(0, "!!document.activeElement?.closest('.search')"), 5000);
    await type("0900111");
    await sleep(100);
    await key("Enter");
    const there = await until("chat again", () => evaluate(2, "location.pathname === '/chat/lan'"), 10000).catch(() => false);
    check("finding a customer by phone opens their chat, even if the account was closed", there && (await invoke("get_state")).active === "2");
    await evaluate(2, "window.draftKept = 1");
    await invoke("open_customer", { id: lan.id });
    await sleep(1000);
    check("a chat that is already open is not reloaded", (await evaluate(2, "window.draftKept")) === 1);

    // Reminders ring even while notifications are paused.
    const reminder = (text, at, more = {}) => invoke("save_reminder", { reminder: { id: "", text, at, account: "", customer: "", told: false, ...more } });
    const past = await reminder("Quá khứ", Date.now() - 1000).catch((e) => e.message);
    await invoke("set_quiet", { until: Date.now() + 60000 });
    const id = await reminder("Gọi chốt đơn", Date.now() + 3000, { customer: lan.id });
    const early = toastTexts().length;
    const rang = await until("reminder", () => toastTexts().find((t) => t.includes("Gọi chốt đơn")), 15000).catch(() => "");
    const dot = await evaluate(0, "document.querySelector('[aria-label^=\"Nhắc việc, 1 việc\"]')?.className ?? ''");
    check("a reminder rings on time with the customer's name", /tương lai/.test(past) && early === 0 && rang.includes("Trần Lan") && dot.includes("news"), rang);
    await invoke("open_profile", { id: "1" });
    await invoke("open_reminder", { id });
    check("a reminder opens its customer's chat", (await invoke("get_state")).active === "2");

    await reminder("Việc lúc tắt app", Date.now() + 2500);
    await s.stop();
    const raw = readFileSync(path.join(OUT, "data/book/book.dat"));
    check("the book is unreadable on disk", !raw.includes("0900111222") && !raw.includes("Lan"), `${raw.length} bytes`);
    await sleep(2000);
    s = await Session.start("book");
    const late = await until("late reminder", () => toastTexts().find((t) => t.includes("Việc lúc tắt app")), 15000).catch(() => "");
    const again = toastTexts().filter((t) => t.includes("Gọi chốt đơn")).length;
    check("what came due while the app was closed rings at the next start, once", !!late && again === 1, `${late} / ${again}`);

    await invoke("set_password", { current: "", new: "mat-khau" });
    await invoke("lock_app");
    const denied = await invoke("get_book").catch((e) => e.message);
    await invoke("unlock", { password: "mat-khau" });
    await invoke("delete_profile", { id: "2" });
    const orphan = (await invoke("get_book")).customers[0];
    check("the book is locked with the app, and outlives a deleted account", /đang khóa/.test(denied) && orphan.name === "Trần Lan" && orphan.account === "", denied);
    await s.stop();
  },

  async spaces() {
    const store = localStore(5);
    store.profiles[4].sleep = true;
    const s = await Session.start("spaces", store);
    for (const i of [1, 2, 3, 4]) await loaded(i);
    for (const i of [1, 2]) await evaluate(i, `document.cookie = "user=${i}; max-age=86400"`);
    await invoke("save_workspace", { name: "Tất cả" });
    for (const id of ["1", "2", "5"]) await invoke("close_profile", { id });
    await invoke("set_grid", { grid: 1 });
    await invoke("open_profile", { id: "4" });
    await invoke("save_workspace", { name: "Bán hàng" });
    const pick = (name) => evaluate(0, `[...document.querySelectorAll(".spaces button")].find((b) => b.textContent === ${JSON.stringify(name)}).click()`);
    const now = async () => (({ open, panes, grid }) => `${[...open].sort()} | ${panes} | ${grid}`)(await invoke("get_state"));
    const settled = (want) => until(want, async () => (await now()) === want, 15000).then(() => want, now);

    await pick("Tất cả");
    const all = await settled("1,2,3,4,5 | 1,2 | 2");
    for (const i of [1, 2]) await loaded(i);
    const r1 = await panesMatch(s.pid);
    const cookies = [await evaluate(1, "document.cookie"), await evaluate(2, "document.cookie")];
    const { asleep } = await invoke("get_state");
    await pick("Bán hàng");
    const two = await settled("3,4 | 4 | 1");
    const r2 = await panesMatch(s.pid);
    // Their browsers have to go too, or the memory is not given back.
    const gone = await until("closed", async () => !(await targets(1).then(() => true, () => false)) && !(await targets(2).then(() => true, () => false)), 15000).catch(() => false);
    const pressed = await evaluate(0, "[...document.querySelectorAll('.spaces [aria-pressed=true]')].map((b) => b.textContent).join()");
    check("a workspace opens its accounts and layout and closes the rest", r1.ok && r2.ok && gone && pressed === "Bán hàng", `${all} -> ${two} ${r1.detail}${r2.detail}`);
    check("accounts closed by a workspace stay signed in, sleepers stay asleep", cookies.join() === "user=1,user=2" && asleep.join() === "5", `${cookies} asleep ${asleep}`);

    const { workspaces } = await invoke("get_state");
    const ids = ["Bán hàng", "Tất cả", "Bán hàng", "Tất cả"].map((n) => workspaces.find((w) => w.name === n).id);
    // Resolves once every switch is done, so nothing moves while sampling.
    await evaluate(0, `Promise.all(${JSON.stringify(ids)}.map((id) => window.__TAURI_INTERNALS__.invoke("open_workspace", { id })))`);
    const last = await now();
    for (const i of [1, 2]) await loaded(i);
    const r3 = await panesMatch(s.pid);
    check("switching workspaces quickly ends at the last one", last === "1,2,3,4,5 | 1,2 | 2" && r3.ok, `${last} ${r3.detail}`);
    await invoke("delete_profile", { id: "3" });
    await invoke("delete_profile", { id: "4" });
    const left = (await invoke("get_state")).workspaces.map((w) => w.name);
    check("a workspace without accounts goes away", left.join() === "Tất cả", left.join());
    await s.stop();
  },

  /** The right-click menu is the browser's own window. */
  async menu() {
    const store = localStore(3);
    store.profiles[1].name = "Shop A&B";
    const s = await Session.start("menu", store);
    for (const i of [1, 2, 3]) await loaded(i);
    const link = `http://127.0.0.1:${sitePort}/post/7?c=${COLORS[2]}`;
    await evaluate(1, `document.body.insertAdjacentHTML("beforeend", '<p><a href="${link}" style="color:white">bài viết</a></p>')`);
    const rightClick = async (selector) => {
      const { x, y } = await evaluate(1, `(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect())`);
      const page = (await targets(1))[0];
      for (const type of ["mousePressed", "mouseReleased"]) await cdp(page, "Input.dispatchMouseEvent", { type, x, y, button: "right", clickCount: 1 });
    };
    const pick = (...names) => pickMenu(s.pid, ...names);
    win(s.pid, ["-Do", "reveal"]);
    await rightClick("a");
    const picked = pick("Mở link bằng tài khoản khác", "Tài khoản 3");
    const there = await until("link", () => evaluate(3, "location.pathname === '/post/7'"), 10000).catch(() => false);
    const { active } = await invoke("get_state");
    check("right-click opens a link with another account", there && active === "3" && (await evaluate(1, "location.pathname")) === "/", picked);
    await invoke("open_profile", { id: "1" });
    await evaluate(1, "history.pushState(0, '', '/trang/9')");
    await rightClick("body");
    const page = pick("Mở trang này bằng tài khoản khác", "Shop A&B");
    const moved = await until("page", () => evaluate(2, "location.pathname === '/trang/9'"), 10000).catch(() => false);
    check("right-click opens the current page with another account", moved, page);
    await s.stop();
  },

  /** The offer to remember a password is a window of the browser's own. */
  async passwords() {
    const store = localStore(1);
    store.profiles[0].url = `http://127.0.0.1:${sitePort}/login`;
    const offers = async (savePasswords) => {
      const s = await Session.start(`passwords-${savePasswords}`, { ...store, settings: { savePasswords } });
      await loaded(1);
      const page = (await targets(1))[0];
      for (const [name, text] of [["user", "lan"], ["pw", "mat-khau-thu"]]) {
        const { x, y } = await evaluate(1, `(({ x, y }) => ({ x: x + 5, y: y + 5 }))(document.querySelector("[name=${name}]").getBoundingClientRect())`);
        for (const type of ["mousePressed", "mouseReleased"]) await cdp(page, "Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
        for (const c of text) await cdp(page, "Input.dispatchKeyEvent", { type: "char", text: c });
      }
      await evaluate(1, "document.querySelector('form button').click()");
      await sleep(3000);
      const windows = +execFileSync("powershell", ["-NoProfile", "-Command", POPUPS.replace("$APP", s.pid)], { encoding: "utf8" });
      await s.stop();
      return windows;
    };
    const on = await offers(true);
    const off = await offers(false);
    check("the browser offers to remember a password, unless turned off", on > 0 && off === 0, `${on} / ${off} windows`);
  },

  async quiet() {
    const store = localStore(3);
    store.profiles[2].group = "Shop";
    const s = await Session.start("quiet", store);
    execFileSync("powershell", ["-NoProfile", "-Command", `$m=[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]; try { $m::History.Clear('${APP_ID}') } catch {}`]);
    for (const i of [1, 2, 3]) await loaded(i);
    await sleep(21000); // past the loading period
    const title = (i, t) => evaluate(i, `document.title = ${JSON.stringify(t)}`);
    await invoke("set_quiet", { until: Date.now() + 25000 });
    await title(3, "(5) Facebook");
    await sleep(5000);
    const during = toastTexts().length;
    const kept = await invoke("get_history");
    const news = await evaluate(0, "!!document.querySelector('.news')");
    const count = (await invoke("get_state")).unread["3"];
    check("while paused nothing pops up, but it is counted and listed", during === 0 && kept.length === 1 && kept[0].account === "3" && news && count === 5, `${during} toasts, ${kept.length} listed`);
    await until("end of pause", async () => (await evaluate(0, "document.querySelector('.tools .icon').title")) !== "" && (await invoke("get_state")).quiet.length === 0, 40000);
    await title(3, "(6) Facebook");
    const toast = await until("toast", () => toastTexts().find((t) => t.includes("6 thông báo")), 10000).catch(() => "");
    check("notifications return by themselves when the pause ends", !!toast, toast);

    const now = new Date().getHours() * 60 + new Date().getMinutes();
    const { settings } = await invoke("get_state");
    const day = 24 * 60;
    await invoke("save_settings", { settings: { ...settings, quietDaily: true, quietFrom: (now + day - 1) % day, quietTo: (now + 30) % day, quietGroup: "Shop" } });
    await sleep(500);
    const { quiet } = await invoke("get_state");
    await title(3, "(7) Facebook");
    await sleep(4000);
    check("quiet hours only silence the chosen group", quiet.join() === "3" && !toastTexts().some((t) => t.includes("7 thông báo")), quiet.join());

    await invoke("set_password", { current: "", new: "mat-khau" });
    await invoke("lock_app");
    await sleep(500);
    const state = await invoke("get_state");
    const denied = await invoke("get_history").catch((e) => e.message);
    check("lock hides past notifications and saved replies", /đang khóa/.test(denied) && state.snippets.length === 0, denied);
    await s.stop();
  },

  async isolation() {
    let s = await Session.start("isolation", localStore(2));
    await loaded(1);
    await loaded(2);
    for (const i of [1, 2])
      await evaluate(i, `document.cookie = "user=${i}; max-age=86400"; localStorage.user = "${i}"`);
    const read = (i) => evaluate(i, "document.cookie + '|' + localStorage.user");
    const before = [await read(1), await read(2)];
    check("two accounts on one site keep separate cookies and storage", before.join() === "user=1|1,user=2|2", before.join());

    const denied = await evaluate(1, `window.__TAURI_INTERNALS__
      ? window.__TAURI_INTERNALS__.invoke("get_state").then(() => "ALLOWED", (e) => "denied: " + e)
      : "no bridge"`);
    check("web pages cannot call app commands", denied !== "ALLOWED", denied);

    await evaluate(1, "document.title = '(7) Facebook'");
    const { unread } = await until("unread", async () => {
      const st = await invoke("get_state");
      return st.unread["1"] === 7 && st;
    }, 5000).catch(() => invoke("get_state"));
    check("unread count read from page title", unread["1"] === 7 && !unread["2"], JSON.stringify(unread));

    await evaluate(1, "void window.open(location.href, 'popup', 'width=400,height=300')");
    const popup = await until("popup", async () => (await targets(1)).length === 2 && targets(1), 8000).catch(() => null);
    const cookies = popup && (await Promise.all(popup.map((t) => evaluate(1, "document.cookie", t))));
    check("popup opens and shares its account's session", !!popup && cookies.every((c) => c === "user=1"), String(cookies));
    if (popup) await evaluate(1, "window.open('', 'popup').close()", popup.find((t) => t.id !== popup[0].id));

    await s.stop();
    s = await Session.start("isolation");
    await loaded(1);
    await loaded(2);
    const after = [await read(1), await read(2)];
    check("sessions survive a restart", after.join() === before.join(), after.join());
    await s.stop();
  },

  async launches() {
    const failures = [];
    const times = [];
    for (let i = 1; i <= 20; i++) {
      const t = Date.now();
      const s = await Session.start("launches", i === 1 ? localStore(5) : undefined);
      await until("restore", async () => (await invoke("get_state")).panes.length === 2);
      for (let slot = 1; slot <= 5; slot++) await loaded(slot);
      times.push(Date.now() - t);
      const first = await panesMatch(s.pid);
      if (!first.ok) failures.push(`launch ${i}: ${first.detail}`);
      // Background accounts must also paint once brought forward.
      for (const id of ["3", "4", "5"]) {
        await invoke("open_profile", { id });
        const r = await panesMatch(s.pid);
        if (!r.ok) failures.push(`launch ${i} account ${id}: ${r.detail}`);
      }
      await s.stop();
      process.stdout.write(".");
    }
    console.log();
    times.sort((a, b) => a - b);
    check("20 launches with 5 accounts, no blank page", failures.length === 0,
      failures[0] ?? `ready in ${times[10]} ms median, ${times[19]} ms worst`);
  },

  async resize() {
    const s = await Session.start("resize", localStore(4));
    for (const i of [1, 2, 3, 4]) await loaded(i);
    await invoke("set_ratio", { x: 0.37, y: 0.61, done: true });
    const steps = [
      ["-Do", "resize", "-Width", 900, "-Height", 600],
      ["-Do", "resize", "-Width", 1500, "-Height", 900],
      ["-Do", "maximize"], ["-Do", "restore"],
      ["-Do", "minimize"], ["-Do", "restore"],
      ["-Do", "resize", "-Width", 1201, "-Height", 777],
    ];
    const bad = [];
    for (const grid of [2, 4, 1]) {
      await invoke("set_grid", { grid });
      for (const step of steps) {
        win(s.pid, step.map(String));
        if (step[1] === "minimize") continue;
        const r = await panesMatch(s.pid);
        if (!r.ok) bad.push(`${step.join(" ")} grid=${grid}: ${r.detail}`);
      }
    }
    check("resize, maximise, minimise and split keep panes filled", bad.length === 0, bad[0] ?? `scale ${win(s.pid).scale}`);

    // Rapid switching, several commands in flight at once.
    await Promise.all(Array.from({ length: 30 }, (_, i) => invoke("open_profile", { id: `${(i % 4) + 1}` })));
    const r = await panesMatch(s.pid);
    check("30 overlapping account switches settle correctly", r.ok, r.detail);

    await invoke("close_profile", { id: "2" });
    await invoke("open_profile", { id: "2" });
    await loaded(2);
    const r2 = await panesMatch(s.pid);
    check("closing and reopening an account works", r2.ok, r2.detail);
    await s.stop();
  },

  async proxy() {
    const a = makeProxy("A");
    const b = makeProxy("B");
    const pa = await listen(a.server);
    const pb = await listen(b.server);
    const url = `http://site.test/?c=${COLORS[0]}`;
    const s = await Session.start("proxy", {
      profiles: [
        profile(1, url, `http://127.0.0.1:${pa}`),
        profile(2, url, `http://127.0.0.1:${pb}`),
        profile(3, `http://127.0.0.1:${sitePort}/leak`, "http://127.0.0.1:1"),
        profile(4, "https://www.facebook.com/", `http://127.0.0.1:${pa}`),
      ],
      open: ["1", "2"],
      panes: ["1", "2"],
      grid: 2,
    });
    await loaded(1);
    await loaded(2);
    const via = [await evaluate(1, "document.body.dataset.via"), await evaluate(2, "document.body.dataset.via")];
    check("each account uses its own proxy", via.join() === "A,B", via.join());

    await invoke("open_profile", { id: "3" });
    await sleep(4000);
    check("dead proxy blocks the page instead of going direct", !hits.some((h) => h.startsWith("/leak")));

    await invoke("open_profile", { id: "4" });
    const fb = await until("facebook via proxy", () => evaluate(4, "location.hostname.endsWith('facebook.com') && document.readyState === 'complete' && document.title"))
      .catch((e) => e.message);
    check("Facebook loads over HTTPS through the proxy", a.seen.some((u) => u.includes("facebook.com:443")), fb);

    const ice = `new Promise(async (ok) => {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
      const found = [];
      pc.onicecandidate = (e) => e.candidate ? found.push(e.candidate.candidate) : ok(found);
      pc.createDataChannel("x");
      await pc.setLocalDescription(await pc.createOffer());
      setTimeout(() => ok(found), 8000);
    })`;
    const candidates = await evaluate(4, ice);
    const udp = candidates.filter((c) => / udp /i.test(c));
    // Candidate text contains addresses, so only counts are printed.
    check("WebRTC exposes no address outside the proxy", udp.length === 0, `${udp.length} udp of ${candidates.length} candidates`);
    await s.stop();
    a.server.close();
    b.server.close();
  },

  async facebook() {
    const rows = [];
    const blank = [];
    for (const n of [2, 5, 10]) {
      const profiles = Array.from({ length: n }, (_, i) => profile(i + 1, "https://www.facebook.com/"));
      const s = await Session.start(`facebook-${n}`, { profiles, open: profiles.map((p) => p.id), panes: ["1", "2"], grid: 2 });
      for (let i = 1; i <= n; i++)
        await until(`facebook ${i}`, () =>
          evaluate(i, "document.readyState === 'complete' && !!document.querySelector('input') && document.body.innerText.length > 50"), 60000)
          .catch((e) => blank.push(`${n} accounts, #${i}: ${e.message}`));
      await sleep(20000);
      const m = await invoke("memory_usage");
      rows.push({ accounts: n, mb: Math.round(m.bytes / 2 ** 20), processes: m.processes });
      win(s.pid, ["-Save", path.join(OUT, `facebook-${n}.png`)]);
      await s.stop();
    }
    check("Facebook login page renders in 2, 5 and 10 accounts", blank.length === 0, blank[0] ?? "");
    console.table(rows);
    writeFileSync(path.join(OUT, "memory.json"), JSON.stringify(rows, null, 2));
  },

  async accounts() {
    const input = (more) => ({ id: "", name: "Mới", url: local(1), color: 0, group: "", note: "", muted: false, sleep: false, proxy: null, ...more });
    let s = await Session.start("accounts", localStore(2));
    await loaded(1);
    await loaded(2);
    const dir = path.join(OUT, "data/accounts");

    await evaluate(1, "document.cookie = 'keep=yes; max-age=86400'");
    await invoke("close_profile", { id: "1" });
    await invoke("open_profile", { id: "1" });
    await loaded(1);
    check("closing and reopening an account keeps its session", (await evaluate(1, "document.cookie")) === "keep=yes");

    const proxy = makeProxy("P");
    const port = await listen(proxy.server);
    const px = { scheme: "http", host: "127.0.0.1", port, user: "", password: null };
    await invoke("save_profile", { input: input({ id: "1", url: "http://site.test/", proxy: px }) });
    await loaded(1);
    check("a new proxy takes effect on an open account", (await evaluate(1, "document.body.dataset.via")) === "P");
    proxy.server.close();

    await invoke("delete_profile", { id: "2" });
    check("deleting an account deletes its session folder", !existsSync(path.join(dir, "sessions/2")), readdirSync(path.join(dir, "sessions")).join());
    const id = await invoke("save_profile", { input: input({ name: "Sau khi xóa" }) });
    check("a deleted account's id is not reused", id === "3", id);

    for (const name of ["B", "C"]) await invoke("save_profile", { input: input({ name, group: "Nhóm" }) });
    const order = async () => (await invoke("get_state")).profiles.map((p) => p.id).join();
    const before = await order();
    await evaluate(0, `(async () => {
      const [from, to] = ["B", "C"].map((n) => [...document.querySelectorAll(".row")].find((r) => r.querySelector(".name").textContent === n));
      const dataTransfer = new DataTransfer();
      const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
      const tick = () => new Promise((ok) => setTimeout(ok, 100));
      fire(to, "dragstart"); await tick(); fire(from, "dragover"); await tick(); fire(from, "drop"); await tick();
    })()`);
    await until("order", async () => (await order()) !== before, 5000).catch(() => {});
    check("dragging reorders accounts", before === "1,3,4,5" && (await order()) === "1,3,5,4", `${before} -> ${await order()}`);

    const file = path.join(dir, "test.msbackup");
    await s.stop();
    s = await Session.start("accounts", undefined, { MS_BACKUP_FILE: file });
    check("list and order survive a restart", (await order()) === "1,3,5,4", await order());
    const secret = { scheme: "socks5", host: "h.test", port: 9, user: "u", password: "mat-khau-proxy" };
    await invoke("save_profile", { input: input({ id: "3", name: "Có proxy", proxy: secret }) });
    await invoke("save_snippet", { snippet: { id: "", title: "Ship", text: "20k" } });
    await invoke("save_workspace", { name: "Bộ 1" });
    const customer = await invoke("save_customer", { customer: { id: "", name: "Khách Hà", phone: "0911", tags: [], note: "", account: "3", link: "" } });
    await invoke("save_reminder", { reminder: { id: "", text: "Giao hàng", at: Date.now() + 86400000, account: "3", customer, told: false } });
    await invoke("export_backup", { password: "sao-luu-1" });
    const onDisk = readFileSync(path.join(dir, "profiles.json"), "utf8") + readFileSync(file, "utf8");
    check("proxy password is never written in clear", !onDisk.includes("mat-khau-proxy"));
    const wrong = await invoke("import_backup", { password: "sai-mat-khau" }).catch((e) => e.message);
    const again = await invoke("import_backup", { password: "sao-luu-1" });
    await s.stop();
    s = await Session.start("accounts-new-pc", { profiles: [] }, { MS_BACKUP_FILE: file });
    const added = await invoke("import_backup", { password: "sao-luu-1" });
    const { profiles, workspaces } = await invoke("get_state");
    const account = profiles.find((p) => p.name === "Có proxy");
    const restored = account?.proxy;
    const book = await invoke("get_book");
    const joined = book.customers[0]?.account === account?.id && book.reminders[0]?.customer === book.customers[0]?.id && workspaces[0]?.open.every((id) => profiles.some((p) => p.id === id));
    check("backup restores on another machine and skips duplicates", /Sai mật khẩu/.test(wrong) && Object.values(again).every((n) => n === 0) && Object.values(added).join() === "4,1,1,1,1" && joined && restored?.hasPassword === true, `${wrong} / ${JSON.stringify([again, added])}`);
    await s.stop();
  },

  async proxyauth() {
    const auth = `Basic ${Buffer.from("user:pa:ss").toString("base64")}`;
    const http1 = makeProxy("H", auth);
    const socks = makeSocks("user", "pa:ss");
    const [ph, ps] = [await listen(http1.server), await listen(socks.server)];
    const url = `http://127.0.0.1:${sitePort}/?c=${COLORS[0]}`;
    const s = await Session.start("proxyauth", { profiles: [] });
    const add = (scheme, port, password, u) =>
      invoke("save_profile", { input: { id: "", name: scheme, url: u, color: 0, group: "", note: "", muted: false, sleep: false, proxy: { scheme, host: "127.0.0.1", port, user: "user", password } } });
    const works = [];
    for (let i = 0; i < 5; i++) {
      const id = await add("http", ph, "pa:ss", "http://site.test/");
      await invoke("open_profile", { id });
      works.push(await loaded(id).then(() => evaluate(id, "document.body.dataset.via"), (e) => e.message));
    }
    check("HTTP proxy with password signs in without asking", works.join() === "H,H,H,H,H", works.join());

    const id = await add("socks5", ps, "pa:ss", url);
    await invoke("open_profile", { id });
    await loaded(id);
    check("SOCKS5 proxy with password works", socks.seen.length > 0, `${socks.seen.length} connections`);

    const badSocks = await add("socks5", ps, "sai", `http://127.0.0.1:${sitePort}/blocked`);
    await invoke("open_profile", { id: badSocks });
    await sleep(3000);
    const badHttp = await add("http", ph, "sai", "http://site.test/bad");
    await invoke("open_profile", { id: badHttp });
    const notice = await until("notice", () => evaluate(0, "document.querySelector('.notice p')?.textContent"), 15000).catch((e) => e.message);
    check("wrong proxy password blocks the page and says why", !hits.some((h) => h.startsWith("/blocked")) && !http1.seen.some((u) => u.includes("/bad")) && /từ chối đăng nhập/.test(notice), notice);

    // Results are IP addresses, so only their validity is printed.
    const test = (scheme, port, password) =>
      invoke("check_proxy", { id: "", proxy: { scheme, host: "127.0.0.1", port, user: "user", password } }).then((ip) => (net.isIP(ip) ? "ok" : "not an IP"), () => "refused");
    const checked = [await test("http", ph, "pa:ss"), await test("socks5", ps, "pa:ss"), await test("http", ph, "sai"), await test("socks5", ps, "sai")];
    check("the proxy check button tells good proxies from bad ones", checked.join() === "ok,ok,refused,refused", checked.join());

    http1.logins.length = 0;
    await evaluate(1, "void (location.href = 'http://site.test/ask-login')");
    await sleep(3000);
    check("websites asking for a login never get the proxy password", http1.siteLogins.length === 0 && http1.asked > 0, `${http1.asked} requests`);
    await s.stop();
    http1.server.close();
    socks.server.close();
  },

  async notifications() {
    const s = await Session.start("notifications", localStore(3));
    execFileSync("powershell", ["-NoProfile", "-Command", `$m=[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]; try { $m::History.Clear('${APP_ID}') } catch {}`]);
    for (const i of [1, 2, 3]) await loaded(i);
    const unread = async (id) => (await invoke("get_state")).unread[id] ?? 0;
    const title = (i, t) => evaluate(i, `document.title = ${JSON.stringify(t)}`);
    await title(3, "(2) Facebook");
    await sleep(700);
    const hidden = await unread("3");
    await title(3, "Lan đã nhắn tin");
    await sleep(1000);
    await title(3, "(2) Facebook");
    await sleep(3500);
    const blinking = await unread("3");
    await title(3, "Facebook");
    await sleep(4000);
    check("unread count works off screen, ignores blinking, clears when read", hidden === 2 && blinking === 2 && (await unread("3")) === 0, `${hidden}, ${blinking}, ${await unread("3")}`);

    await sleep(16000); // past the loading period, when counts are old news
    win(s.pid, ["-Do", "minimize"]);
    await title(3, "(5) Facebook");
    const toasts = await until("toast", () => { const t = toastTexts(); return t.length && t; }, 10000).catch(() => []);
    check("new messages raise a Windows notification", toasts.some((t) => t.includes("Tài khoản 3") && t.includes("5 thông báo")), toasts.join(" | "));

    const permission = await evaluate(2, "Notification.permission");
    check("an account's site may notify without asking", permission === "granted", permission);
    const seen = await evaluate(2, "[document.visibilityState, document.hasFocus(), 'PushManager' in window].join()");
    check("pages know nobody is watching while the app is minimised", seen === "hidden,false,false", seen);
    await evaluate(2, "void new Notification('Lan', { body: 'Còn hàng không shop?' })");
    const own = await until("page toast", () => toastTexts().find((t) => t.includes("Còn hàng")), 10000).catch((e) => e.message);
    check("a page's own notification is shown under its account's name", /Tài khoản 2/.test(own), own);

    check("sites without a count in their title still get a badge", (await unread("2")) === 1, `${await unread("2")}`);
    await evaluate(2, `(async () => {
      await navigator.serviceWorker.register('/sw.js');
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification('Minh', { body: 'Qua service worker', actions: [{ action: 'a', title: 'Trả lời' }] });
    })()`);
    const worker = await until("worker toast", () => toastTexts().find((t) => t.includes("Qua service worker")), 10000).catch((e) => e.message);
    check("notifications meant for a service worker arrive too", /Tài khoản 2.*Minh/.test(worker), worker);
    await invoke("open_profile", { id: "2" });
    check("opening the account clears that badge", (await unread("2")) === 0);
    win(s.pid, ["-Do", "reveal"]);
    const back = await until("page back", () => evaluate(2, "document.visibilityState === 'visible'"), 5000).catch((e) => e.message);
    check("pages are shown again when the window returns", back === true, back);
    await invoke("test_notification");
    const trial = await until("trial toast", () => toastTexts().find((t) => t.includes("đang hoạt động")), 10000).catch((e) => e.message);
    check("the user can send a trial notification", /Multi-Socials/.test(trial), trial);

    await invoke("set_muted", { id: "1", muted: true });
    await title(1, "(9) Facebook");
    await sleep(3500);
    check("muted accounts stay quiet but keep their count", !toastTexts().some((t) => t.includes("9 thông báo")) && (await unread("1")) === 9);
    win(s.pid, ["-Do", "reveal"]);
    await s.stop();
  },

  async clicks() {
    const s = await Session.start("clicks", localStore(2), { MS_CLICK_TOASTS: "1" });
    for (const i of [1, 2]) await loaded(i);
    win(s.pid, ["-Do", "minimize"]);
    await evaluate(2, "void (new Notification('Lan', { body: 'Bấm em đi' }).onclick = () => (window.clicked = true))");
    const told = await until("click", () => evaluate(2, "!!window.clicked"), 10000).catch((e) => e.message);
    check("clicking a notification tells the page which one it was", told === true, told);
    await s.stop();
  },

  // Needs the internet: the real sites, not signed in.
  async sites() {
    const urls = ["https://zalo.me/", "https://discord.com/channels/@me", "https://web.telegram.org/a/", "https://web.whatsapp.com/"];
    const profiles = urls.map((u, i) => profile(i + 1, u));
    const s = await Session.start("sites", { ...localStore(4), profiles });
    const facts = [];
    for (const i of [1, 2, 3, 4]) {
      const ask = "document.readyState === 'complete' && location.host + ' ' + Notification.permission";
      await until(urls[i - 1], () => evaluate(i, ask), 60000);
      await sleep(3000);
      facts.push(await evaluate(i, ask));
    }
    check("real messaging sites may notify", facts.every((f) => /granted$/.test(f)), facts.join(", "));
    const discord = await evaluate(2, "(() => { const f = document.createElement('iframe'); document.head.append(f); const v = f.contentWindow.localStorage.getItem('notifications'); f.remove(); return v; })()");
    check("Discord's desktop notifications are on", /"desktopType":"ALL"/.test(discord), discord);
    await s.stop();
  },

  async lock() {
    let s = await Session.start("lock", localStore(2), { MS_MINUTE_MS: "1000" });
    await loaded(1);
    await loaded(2);
    await evaluate(1, "void window.open(location.href, 'popup', 'width=400,height=300')");
    await until("popup", async () => (await targets(1)).length === 2);
    await invoke("set_password", { current: "", new: "mat-khau" });
    const popups = () => +execFileSync("powershell", ["-NoProfile", "-Command", POPUPS.replace("$APP", s.pid)], { encoding: "utf8" });
    const popupsBefore = popups();
    await invoke("lock_app");
    await until("lock screen", () => evaluate(0, "!!document.querySelector('.lock')"));
    await sleep(500);
    const { width, height, scale } = win(s.pid, ["-Save", path.join(OUT, "ui-lock.png")]);
    const middle = win(s.pid, ["-Points", `${Math.round(width * 0.4)},${height >> 1};${Math.round(width * 0.9)},${height >> 1}`]).colors;
    const denied = await invoke("open_profile", { id: "1" }).catch((e) => e.message);
    const seen = await invoke("get_state");
    check("lock hides pages, popups, names and refuses commands",
      !middle.some((c) => COLORS.includes(c)) && /đang khóa/.test(denied) && seen.profiles.length === 0 && popupsBefore === 1 && popups() === 0,
      `${middle} popups ${popupsBefore}->${popups()} scale ${scale}`);
    const wrong = await invoke("unlock", { password: "sai" }).catch((e) => e.message);
    await invoke("unlock", { password: "mat-khau" });
    const back = await panesMatch(s.pid);
    check("only the right password unlocks", /không đúng/.test(wrong) && back.ok && popups() === 1, back.detail);
    await s.stop();

    s = await Session.start("lock", undefined, { MS_MINUTE_MS: "1000" });
    await loaded(1); // still loads, so messages can arrive
    await sleep(1000);
    const cold = win(s.pid, ["-Do", "reveal", "-Points", `${width >> 1},${height >> 1}`]).colors[0];
    check("app starts locked", (await invoke("get_state")).locked && !COLORS.includes(cold), cold);
    await invoke("unlock", { password: "mat-khau" });
    const { settings } = await invoke("get_state");
    await invoke("save_settings", { settings: { ...settings, lockMinutes: 3 } });
    const locked = await until("auto lock", async () => (await invoke("get_state")).locked, 60000).catch(() => false);
    check("locks itself when the PC is idle", locked);
    await invoke("unlock", { password: "mat-khau" });
    await evaluate(1, "void window.open(location.href, 'popup', 'width=400,height=300')");
    await until("popup", async () => (await targets(1)).length === 2);
    const t = Date.now();
    await invoke("close_profile", { id: "1" });
    check("closing an account closes its popups promptly", popups() === 0 && Date.now() - t < 5000, `${Date.now() - t} ms`);
    await s.stop();
  },

  async sleeping() {
    const store = localStore(3);
    store.profiles[2].sleep = true;
    store.settings = { sleepMinutes: 4 };
    const s = await Session.start("sleeping", store, { MS_MINUTE_MS: "1000" });
    await loaded(1);
    const start = await invoke("get_state");
    await invoke("open_profile", { id: "3" });
    await loaded(3);
    await evaluate(3, "document.cookie = 'nap=1; max-age=86400'");
    const awake = await invoke("memory_usage");
    await invoke("open_profile", { id: "1" });
    await invoke("open_profile", { id: "2" }); // takes the active pane, not 3's
    const { panes } = await invoke("get_state");
    if (panes.includes("3")) await invoke("set_grid", { grid: 1 });
    await until("asleep", async () => (await invoke("get_state")).asleep.includes("3"), 20000);
    const napping = await invoke("memory_usage");
    await invoke("open_profile", { id: "3" });
    await loaded(3);
    check("sleeping frees memory and waking keeps the session",
      start.asleep.join() === "3" && napping.processes < awake.processes && (await evaluate(3, "document.cookie")) === "nap=1",
      `${Math.round(awake.bytes / 2 ** 20)} -> ${Math.round(napping.bytes / 2 ** 20)} MB`);
    await s.stop();
  },

  async keys() {
    const s = await Session.start("keys", localStore(3));
    for (const i of [1, 2, 3]) await loaded(i);
    await invoke("set_grid", { grid: 1 });
    await invoke("open_profile", { id: "1" });
    const press = async (codes) => {
      for (let i = 0; i < 5; i++) if (win(s.pid, ["-Keys", codes]).sent) return true;
      return false;
    };
    const sent = await press("17,51"); // Ctrl+3
    await until("switch", async () => (await invoke("get_state")).active === "3", 5000).catch(() => {});
    check("Ctrl+3 opens the third account while a page has focus", (await invoke("get_state")).active === "3", sent ? "" : "could not take focus, nothing was typed");

    const searched = await press("17,75"); // Ctrl+K
    const box = await until("search", () => evaluate(0, "document.activeElement?.closest('.search') ? 'open' : ''"), 5000).catch(() => "closed");
    check("Ctrl+K opens the search box while a page has focus", box === "open", searched ? box : "could not take focus, nothing was typed");
    await escape();

    await invoke("set_grid", { grid: 2 });
    await sleep(500);
    const drag = await evaluate(0, "(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(document.querySelector('.divider.x').getBoundingClientRect())");
    const ui = (await targets(0))[0];
    const mouse = (type, x) => cdp(ui, "Input.dispatchMouseEvent", { type, x, y: drag.y, button: "left", buttons: 1, clickCount: 1 });
    await mouse("mousePressed", drag.x);
    for (let d = 40; d <= 200; d += 40) await mouse("mouseMoved", drag.x - d);
    await sleep(200);
    await mouse("mouseReleased", drag.x - 200);
    await sleep(500);
    const r = await panesMatch(s.pid);
    const { ratioX } = await invoke("get_state");
    check("dragging the divider resizes both pages", ratioX < 0.4 && r.ok, `ratio ${ratioX.toFixed(2)} ${r.detail}`);
    await s.stop();
  },

  async many() {
    const s = await Session.start("many", localStore(9));
    for (let i = 1; i <= 9; i++) await loaded(i);
    const bad = [];
    for (const collapsed of [false, true]) {
      await invoke("set_collapsed", { collapsed });
      for (const grid of [9, 6, 4, 2]) {
        await invoke("set_grid", { grid });
        const r = await panesMatch(s.pid);
        if (!r.ok) bad.push(`grid ${grid} collapsed ${collapsed}: ${r.detail}`);
      }
    }
    for (let left = 8; left >= 5; left--) {
      await invoke("set_grid", { grid: 9 });
      await invoke("close_profile", { id: `${left + 1}` });
      const r = await panesMatch(s.pid);
      if (!r.ok) bad.push(`${left} panes: ${r.detail}`);
    }
    const bar = await evaluate(1, "(() => { const d = document.createElement('div'); d.style.height = '5000px'; document.body.append(d); const w = innerWidth - document.documentElement.clientWidth; d.remove(); return w; })()");
    check("page scrollbars take no width", bar === 0, `${bar} px`);
    check("grids of 2 to 9 accounts, sidebar open or collapsed", bad.length === 0, bad[0] ?? "");

    // Block the settings file so the app has a real failure to report.
    await invoke("set_collapsed", { collapsed: false });
    const blocker = path.join(OUT, "data", "many", "profiles.json.tmp");
    await sleep(300);
    mkdirSync(blocker);
    await evaluate(0, "document.querySelector('.grids button:last-child').click()");
    await until("notice", () => evaluate(0, "document.querySelector('.notice p')?.textContent"), 5000);
    await sleep(300);
    const shown = await panesMatch(s.pid, 48);
    win(s.pid, ["-Do", "reveal", "-Save", path.join(OUT, "ui-notice.png")]);
    rmSync(blocker, { recursive: true });
    await evaluate(0, "document.querySelector('.notice button').click()");
    await sleep(300);
    const hidden = await panesMatch(s.pid);
    check("pages make room for a message", shown.ok && hidden.ok, shown.detail + hidden.detail);

    await invoke("set_grid", { grid: 2 });
    await invoke("open_profile", { id: "1" });
    const seen = [];
    for (let i = 0; i < 3; i++) {
      await invoke("turn_page", { step: 1 });
      seen.push((await invoke("get_state")).panes.join("+"));
    }
    const r = await panesMatch(s.pid);
    check("paging reaches every open account", [...new Set(seen.join("+").split("+"))].length === 5 && r.ok, `${seen} ${r.detail}`);

    await invoke("set_grid", { grid: 4 });
    await sleep(500);
    const { panes } = await invoke("get_state");
    const width = () => evaluate(panes[0], "innerWidth");
    const fitted = await width();
    await invoke("navigate", { id: panes[0], to: "reload" });
    await sleep(1500);
    const afterReload = await width();
    const { settings } = await invoke("get_state");
    await invoke("save_settings", { settings: { ...settings, fitPages: false } });
    await sleep(500);
    check("narrow pages are fitted, also after a reload, and it can be turned off", fitted > 760 && Math.abs(afterReload - fitted) < 5 && (await width()) < 700, `${fitted}, ${afterReload}, ${await width()} px`);
    await s.stop();
  },

  async updates() {
    const version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
    let release = {
      version: "9.9.9",
      notes: "Bản thử nghiệm\nDòng thứ hai",
      pub_date: new Date().toISOString(),
      platforms: { "windows-x86_64": { signature: "dWJ1c2g=", url: `http://127.0.0.1:${UPDATE_PORT}/update.exe` } },
    };
    let requests = 0;
    let downloads = 0;
    const server = http.createServer((req, res) => {
      if (req.url === "/latest.json" && release) {
        requests++;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(release));
      } else if (req.url === "/latest.json") {
        requests++;
        res.writeHead(204);
        res.end();
      } else if (req.url === "/update.exe") {
        downloads++;
        res.writeHead(200, { "content-type": "application/octet-stream" });
        res.end(Buffer.alloc(2048, 7));
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise((ok) => server.listen(UPDATE_PORT, "127.0.0.1", ok));
    try {
      const s = await Session.start("updates", localStore(1));
      const notice = await until(
        "update notice",
        () =>
          evaluate(0, "document.querySelector('.notice p')?.textContent").then((t) =>
            t?.includes("9.9.9") ? t : false,
          ),
        20000,
      );
      check("a newer release is found when the app starts", notice.includes("9.9.9"), notice);
      const marked = await evaluate(0, "document.querySelector('.tools .icon:last-child').classList.contains('news')");
      await evaluate(
        0,
        "[...document.querySelectorAll('.notice button')].find((b) => b.textContent.includes('Xem bản mới')).click()",
      );
      await until("update tab", () =>
        evaluate(
          0,
          `document.querySelector('.tabs button[aria-selected="true"]')?.textContent.includes('Cập nhật') && document.querySelector('.sheet .version')?.textContent === 'v${version}' && !!document.querySelector('.notes')`,
        ),
      );
      const tab = await evaluate(
        0,
        "({ selected: document.querySelector('.tabs button[aria-selected=\"true\"]').textContent, version: document.querySelector('.version').textContent, body: document.querySelector('.body')?.textContent, notes: document.querySelector('.notes')?.textContent })",
      );
      check(
        "the update tab shows the running version, the new version and its notes",
        marked && tab.selected.includes("Cập nhật") && tab.version === `v${version}` && tab.body.includes("Đã có bản v9.9.9") && tab.notes === "Bản thử nghiệm\nDòng thứ hai",
        JSON.stringify(tab),
      );
      await evaluate(
        0,
        "[...document.querySelectorAll('.update-actions button')].find((b) => b.textContent.includes('Tải và cài đặt')).click()",
      );
      const failed = await until(
        "download failure reported",
        () => evaluate(0, "document.querySelector('.body .detail')?.textContent"),
        30000,
      );
      // The download events are delivered asynchronously: give a late "Finished" time to (wrongly) overwrite the error.
      await sleep(1500);
      const stillFailed = await evaluate(0, "document.querySelector('.body .bad')?.textContent");
      check(
        "a download that fails signature verification is reported and not installed",
        /Không tải hoặc cài được bản mới/.test(stillFailed ?? "") &&
          /minisign|signature/i.test(failed) &&
          downloads === 1 &&
          (await invoke("get_state")).profiles.length === 1,
        `${failed} requests=${requests} downloads=${downloads}`,
      );
      release = null;
      const before = requests;
      await evaluate(
        0,
        "[...document.querySelectorAll('.update-actions button')].find((b) => b.textContent.includes('Kiểm tra cập nhật')).click()",
      );
      const latest = await until(
        "up to date",
        () => evaluate(0, "document.querySelector('.body .good')?.textContent"),
        20000,
      );
      check(
        "204 from the update server means this is the newest version",
        latest.includes(`(v${version})`) && requests > before,
        `${latest} req=${requests} before=${before}`,
      );
      await s.stop();
    } finally {
      server.close();
    }
  },

  async screens() {
    const fb = "https://www.facebook.com/";
    const names = [["Lan bán hàng", "Cửa hàng"], ["Shop Gốm Nhà Mây", "Cửa hàng"], ["Page khách Minh", "Khách hàng"], ["Zalo cá nhân", ""], ["Đặng Thu Hà", "Khách hàng"], ["TikTok Lan", "Cửa hàng"], ["Insta Gốm", "Cửa hàng"]];
    const urls = { 3: "https://chat.zalo.me/", 5: "https://www.tiktok.com/", 6: "https://www.instagram.com/" };
    const profiles = names.map(([name, group], i) => ({ ...profile(i + 1, urls[i] ?? fb), name, group }));
    const snippets = [
      ["Phí ship", "Dạ phí ship nội thành 20k, ngoại tỉnh 30k. Đơn từ 500k bên em miễn phí ship ạ."],
      ["Số tài khoản", "Dạ anh/chị chuyển khoản giúp em:\nNgân hàng: ...\nSố tài khoản: ..."],
      ["Giá sỉ", "Dạ sỉ từ 10 sản phẩm giảm 15% ạ."],
      ["Hết hàng", "Dạ mẫu này bên em đang tạm hết, có hàng em nhắn mình ngay ạ."],
    ].map(([title, text], i) => ({ id: `${90 + i}`, title, text }));
    const s = await Session.start("screens", { profiles, snippets, open: ["1", "2", "3", "4", "6", "7"], panes: ["1", "2"], grid: 2 });
    const invited = (name, phone, tags, account, note = "") => invoke("save_customer", { customer: { id: "", name, phone, tags, note, account, link: account === "4" ? "" : `https://www.facebook.com/messages/t/${phone.replace(/\D/g, "")}` } });
    const khach = await invited("Trần Thị Lan", "0903 111 222", ["Khách sỉ", "Đã cọc"], "1", "Lấy 20 bộ ấm men lam, giao trước Tết. Thích gói quà.");
    await invited("Anh Minh quán cà phê", "0918 222 333", ["Khách sỉ"], "2");
    await invited("Chị Hoa", "0977 333 444", ["Khách lẻ"], "4");
    await invited("Lê Quốc Bảo", "0935 444 555", ["Khách lẻ", "Hỏi giá"], "1");
    for (const [text, hours, customer] of [["Gọi chị Lan chốt số lượng", 2, khach], ["Đăng bài mẫu mới lên Page", 26, ""], ["Báo giá sỉ cho anh Minh", 50, ""]])
      await invoke("save_reminder", { reminder: { id: "", text, at: Date.now() + hours * 3600000, account: "1", customer, told: false } });
    await invoke("save_workspace", { name: "Bán hàng" });
    await sleep(12000);
    await evaluate(2, "document.title = '(3) Facebook'");
    const shot = async (name) => {
      await sleep(900);
      win(s.pid, ["-Do", "reveal", "-Save", path.join(OUT, `ui-${name}.png`)]);
    };
    const click = (sel, i = 0) => evaluate(0, `document.querySelectorAll(${JSON.stringify(sel)})[${i}].click()`);
    const theme = async (theme) => {
      const { settings } = await invoke("get_state");
      await invoke("save_settings", { settings: { ...settings, theme } });
    };
    await theme("light");
    await shot("two-light");
    await invoke("account_action", { id: "1", action: "pin" });
    const tool = (label) => click(`.tools [aria-label^="${label}"]`);
    await tool("Sổ khách hàng");
    await sleep(300);
    await evaluate(0, "[...document.querySelectorAll('.pick li button')].find((b) => b.textContent.includes('Lan')).click()");
    await shot("customers-light");
    await theme("dark");
    await tool("Nhắc việc");
    await shot("reminders-dark");
    await invoke("account_action", { id: "1", action: "detail" });
    await sleep(1500);
    await shot("account-dark");
    await escape();
    await theme("light");
    await invoke("set_grid", { grid: 6 });
    let icons = [];
    for (let i = 0; i < 40 && icons.length < 7; i++) {
      // TikTok answers a brand-new session with 403 at times; a reload gets in.
      if (i % 10 === 9) await invoke("navigate", { id: "6", to: "reload" });
      icons = Object.keys(await invoke("get_icons"));
      await sleep(1000);
    }
    check("account icons come from the sites", ["1", "2", "3", "5", "6", "7"].every((i) => icons.includes(i)), `accounts ${icons}`);
    await theme("dark");
    await shot("six-dark");
    await invoke("set_collapsed", { collapsed: true });
    await shot("collapsed-dark");
    await invoke("set_grid", { grid: 4 });
    await theme("light");
    await shot("collapsed-light");
    await invoke("set_collapsed", { collapsed: false });

    // Every tab has to fit the smallest window.
    win(s.pid, ["-Do", "resize", "-Width", "916", "-Height", "599"]);
    const overflow = [];
    const fits = async (name) => {
      await sleep(150);
      const over = await evaluate(0, `(() => {
        const sheet = document.querySelector(".sheet"), frame = document.querySelector(".frame");
        const box = frame.getBoundingClientRect();
        const cut = [...frame.querySelectorAll("*")].find((e) => e.getBoundingClientRect().right > box.right + 1);
        return Math.max(sheet.scrollHeight - sheet.clientHeight, sheet.scrollWidth - sheet.clientWidth) + (cut ? " cut:" + cut.className : "");
      })()`);
      if (over !== "0") overflow.push(`${name} ${over}`);
    };
    await click(".tools .icon:last-child");
    await sleep(300);
    const quietDaily = async (on) => invoke("save_settings", { settings: { ...(await invoke("get_state")).settings, quietDaily: on } });
    await quietDaily(true);
    for (let i = 0; i < 7; i++) {
      await click(".tabs button", i);
      await fits(`settings ${i}`);
      if (i === 1) await shot("settings-notices-small");
      if (i === 2) await shot("settings-spaces-small");
      if (i === 6) await shot("settings-update-small");
    }
    await quietDaily(false);
    await shot("settings-small");
    await invoke("set_password", { current: "", new: "mat-khau" });
    await click(".tabs button", 4);
    await fits("settings lock with password");
    await shot("settings-lock-small");
    await click(".tools .icon", 1);
    await sleep(300);
    await fits("saved replies");
    await shot("snippets-small");
    await tool("Sổ khách hàng");
    await sleep(300);
    await fits("customers");
    await shot("customers-small");
    await tool("Nhắc việc");
    await sleep(300);
    await fits("reminders");
    await shot("reminders-small");
    await invoke("account_action", { id: "1", action: "detail" });
    await sleep(1500);
    await fits("account detail");
    await shot("account-small");
    await invoke("set_collapsed", { collapsed: true });
    await shot("rail-small");
    await invoke("set_collapsed", { collapsed: false });
    await invoke("account_action", { id: "1", action: "edit" });
    await sleep(300);
    for (let i = 0; i < 3; i++) {
      await click(".tabs button", i);
      if (i === 2) await click(".segments input", 2);
      await fits(`account ${i}`);
    }
    await shot("edit-proxy-small");
    const { width, height } = win(s.pid);
    check("settings and account pages fit the smallest window", overflow.length === 0, overflow.join("; ") || `${width}x${height}`);

    win(s.pid, ["-Do", "resize", "-Width", "1376", "-Height", "879"]);
    await key("k", { code: "KeyK", ctrlKey: true });
    await sleep(300);
    await type("ship");
    await shot("search-light");
    await escape();
    await invoke("account_action", { id: "1", action: "edit" });
    await sleep(300);
    await click(".tabs button", 0);
    await click(".select button");
    await shot("select-light");
    await evaluate(0, "document.querySelector('.select button').focus()");
    for (const k of ["ArrowDown", "ArrowDown", "Enter"]) await key(k);
    const picked = await evaluate(0, "document.querySelector('.select button span').textContent + (document.querySelector('.popup') ? ' still open' : '')");
    check("the select works from the keyboard", picked === "Zalo", picked);
    await click(".frame > header .icon");
    await click(".tools .icon:last-child");
    await theme("dark");
    await click(".tabs button", 1);
    await shot("settings-dark");
    await click(".tabs button", 6);
    await shot("settings-update-dark");
    // Unread titles in pages nobody is watching fill the list.
    await invoke("open_profile", { id: "1" });
    await invoke("set_grid", { grid: 1 });
    await evaluate(3, "document.title = '(2) Facebook'");
    await evaluate(7, "document.title = '(4) Instagram'");
    await sleep(3000);
    await click(".tools .icon", 0);
    await shot("notices-dark");
    await key("k", { code: "KeyK", ctrlKey: true });
    await shot("search-dark");
    await escape();
    const font = await evaluate(0, "document.fonts.ready.then(() => [...document.fonts].filter((f) => f.status === 'loaded').length)");
    check("Onest font is loaded", font >= 2, `${font} subsets`);
    await s.stop();
  },

  async soak() {
    const minutes = Number(process.argv[3] ?? 10);
    const s = await Session.start("soak", localStore(5));
    for (const i of [1, 2, 3, 4, 5]) await loaded(i);
    const end = Date.now() + minutes * 60000;
    const use = [];
    let bad = "";
    for (let i = 0; Date.now() < end && !bad; i++) {
      await invoke("open_profile", { id: `${(i % 5) + 1}` });
      if (i % 7 === 0) await invoke("set_grid", { grid: [1, 2, 4][(i / 7) % 3] });
      if (i % 5 === 0) await invoke("navigate", { id: `${(i % 5) + 1}`, to: "reload" });
      await sleep(4000);
      const r = await panesMatch(s.pid);
      if (!r.ok) bad = r.detail;
      if (i % 5 === 0) use.push(Math.round((await invoke("memory_usage")).bytes / 2 ** 20));
    }
    check(`${minutes} minutes of constant switching`, !bad, bad || `RAM ${use[0]} MB at start, ${use.at(-1)} MB at end, peak ${Math.max(...use)} MB`);
    await s.stop();
  },
};

mkdirSync(OUT, { recursive: true });
sitePort = await listen(site);
for (const [name, fn] of Object.entries(checks)) {
  if (only ? !only.includes(name) : name === "soak") continue; // soak only on request
  console.log(`\n== ${name}`);
  try {
    await fn();
  } catch (e) {
    check(name, false, e.message);
    for (const child of running) {
      try {
        execFileSync("taskkill", ["/F", "/T", "/PID", `${child.pid}`], { stdio: "ignore" });
      } catch {}
    }
    await sleep(2000);
  }
}
try {
  execFileSync("reg", ["delete", `HKCU\\Software\\Classes\\AppUserModelId\\${APP_ID}`, "/f"], { stdio: "ignore" });
} catch {}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
