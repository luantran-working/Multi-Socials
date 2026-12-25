// In-app updates from GitHub Releases (latest.json).
// Only the UI webview has the updater permission, so the pages cannot call it.
import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { Status } from "./ui";

export const RELEASES = "github.com/luantran-working/Multi-Socials/releases";

const CHECKED_KEY = "multi-socials.update-checked-at";
const DAY = 24 * 60 * 60 * 1000;

export type Available = { version: string; notes: string };
export type AutoCheck =
  /** Found a newer release. */
  | { kind: "found"; update: Available }
  /** Up to date, or checked already today. */
  | { kind: "none" }
  /** Offline or no release yet; the next launch tries again. */
  | { kind: "failed" };

/**
 * Checks GitHub at most once a day. Never throws, so starting the app stays quiet
 * when there is no network or no release published.
 */
export async function autoCheck(force = false): Promise<AutoCheck> {
  if (!force) {
    const last = Number(localStorage.getItem(CHECKED_KEY) ?? 0);
    if (last > 0 && last <= Date.now() && Date.now() - last < DAY) return { kind: "none" };
  }
  try {
    const update = await check({ timeout: 15_000 });
    localStorage.setItem(CHECKED_KEY, String(Date.now()));
    if (!update) return { kind: "none" };
    const found: Available = { version: update.version, notes: update.body?.trim() ?? "" };
    await update.close().catch(() => {});
    return { kind: "found", update: found };
  } catch {
    return { kind: "failed" };
  }
}

type Phase =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | { kind: "found"; version: string; notes: string; date?: string }
  | { kind: "downloading"; version: string; percent: number | null; megabytes: number }
  | { kind: "installing"; version: string }
  | { kind: "restart"; version: string }
  | { kind: "error"; text: string; detail: string };

const detailOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;

/** Settings tab: current version, check, download, install, restart. */
export function UpdateTab() {
  const [version, setVersion] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const held = useRef<Update | null>(null);
  /** Bumped when an attempt ends, so download events that arrive late are ignored. */
  const attempt = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    getVersion().then(
      (v) => alive.current && setVersion(v),
      () => {},
    );
    return () => {
      alive.current = false;
      attempt.current++;
      void held.current?.close().catch(() => {});
      held.current = null;
    };
  }, []);

  const release = async () => {
    attempt.current++;
    const old = held.current;
    held.current = null;
    await old?.close().catch(() => {});
  };

  const look = async () => {
    if (phase.kind === "checking" || phase.kind === "downloading" || phase.kind === "installing") return;
    await release();
    setPhase({ kind: "checking" });
    try {
      const found = await check({ timeout: 20_000 });
      if (!alive.current) {
        await found?.close().catch(() => {});
        return;
      }
      if (!found) {
        setPhase({ kind: "latest" });
        return;
      }
      held.current = found;
      setPhase({ kind: "found", version: found.version, notes: found.body?.trim() ?? "", date: found.date });
    } catch (e) {
      if (!alive.current) return;
      setPhase({ kind: "error", text: "Không kiểm tra được bản mới. Kiểm tra kết nối mạng rồi thử lại.", detail: detailOf(e) });
    }
  };

  // Opening the tab (for example from the "Xem bản mới" banner) checks right away.
  useEffect(() => {
    void look();
  }, []);

  const install = async () => {
    const update = held.current;
    if (!update) return look();
    const target = update.version;
    const run = ++attempt.current;
    const live = () => attempt.current === run;
    let total = 0;
    let got = 0;
    setPhase({ kind: "downloading", version: target, percent: null, megabytes: 0 });
    try {
      await update.downloadAndInstall((event: DownloadEvent) => {
        // The last progress events can be delivered after the command has already failed.
        if (!live()) return;
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
          got = 0;
          setPhase({ kind: "downloading", version: target, percent: total ? 0 : null, megabytes: 0 });
        } else if (event.event === "Progress") {
          got += event.data.chunkLength;
          setPhase({
            kind: "downloading",
            version: target,
            percent: total ? Math.min(99, Math.floor((got / total) * 100)) : null,
            megabytes: got,
          });
        } else {
          setPhase({ kind: "installing", version: target });
        }
      });
      if (!live()) return;
      // Windows normally closes the app to run the installer. If it comes back here, offer a restart.
      attempt.current++;
      held.current = null;
      setPhase({ kind: "restart", version: target });
    } catch (e) {
      if (!live()) return;
      attempt.current++;
      held.current = null;
      void update.close().catch(() => {});
      setPhase({ kind: "error", text: "Không tải hoặc cài được bản mới.", detail: detailOf(e) });
    }
  };

  const busy = phase.kind === "checking" || phase.kind === "downloading" || phase.kind === "installing";

  return (
    <>
      <p className="hint">
        Bản mới được phát hành trên GitHub ({RELEASES}) và có chữ ký số. App tự kiểm tra mỗi ngày một lần khi mở.
        Khi cài bản mới, app sẽ đóng lại; các tài khoản vẫn giữ đăng nhập và tự mở lại.
      </p>
      <div className="setting">
        <div>
          <span className="title">Phiên bản hiện tại</span>
          <small>Bản cài trên máy này</small>
        </div>
        <span className="version">{version ? `v${version}` : "…"}</span>
      </div>

      {phase.kind === "latest" && (
        <Status message={{ ok: true, text: `Bạn đang dùng bản mới nhất${version ? ` (v${version})` : ""}.` }} />
      )}
      {phase.kind === "checking" && (
        <p className="line" role="status"><Icon name="download" /> Đang kiểm tra GitHub…</p>
      )}
      {phase.kind === "error" && (
        <>
          <Status message={{ ok: false, text: phase.text }} />
          <small className="detail">Chi tiết kỹ thuật: {phase.detail}</small>
        </>
      )}

      {phase.kind === "found" && (
        <>
          <div className="setting">
            <div>
              <span className="title">Đã có bản v{phase.version}</span>
              <small>
                {[phase.date ? `Phát hành ${new Date(phase.date).toLocaleDateString("vi")}` : "", version ? `Bạn đang dùng v${version}` : ""]
                  .filter(Boolean)
                  .join(". ")}
                {". "}
              </small>
            </div>
          </div>
          {phase.notes && <pre className="notes" aria-label="Ghi chú bản mới">{phase.notes}</pre>}
          <p className="hint">Khi bấm cài, app sẽ đóng để chạy bộ cài. Các tài khoản vẫn giữ đăng nhập.</p>
        </>
      )}

      {phase.kind === "downloading" && (
        <div className="update-progress">
          <p role="status">
            Đang tải bản v{phase.version}… {phase.percent !== null ? `${phase.percent}%` : mb(phase.megabytes)}
          </p>
          <progress max={100} value={phase.percent ?? undefined} aria-label="Tiến độ tải bản mới" />
        </div>
      )}
      {phase.kind === "installing" && (
        <p className="line" role="status"><Icon name="download" /> Đã tải xong. Đang cài bản v{phase.version}…</p>
      )}
      {phase.kind === "restart" && (
        <p className="line" role="status"><Icon name="check" /> Đã cài bản v{phase.version}. Khởi động lại để dùng bản mới.</p>
      )}

      <div className="line update-actions">
        {(phase.kind === "found" || phase.kind === "restart") ? (
          phase.kind === "found" ? (
            <button type="button" className="primary" onClick={install} disabled={busy}>
              <Icon name="download" />
              Tải và cài đặt v{phase.version}
            </button>
          ) : (
            <button type="button" className="primary" onClick={() => void relaunch()} disabled={busy}>
              Khởi động lại ngay
            </button>
          )
        ) : (
          <button type="button" className={phase.kind === "idle" ? "primary" : undefined} onClick={look} disabled={busy}>
            <Icon name="download" />
            {phase.kind === "checking" ? "Đang kiểm tra…" : "Kiểm tra cập nhật"}
          </button>
        )}
        {phase.kind === "found" && (
          <button type="button" onClick={look} disabled={busy}>Kiểm tra lại</button>
        )}
      </div>
    </>
  );
}
