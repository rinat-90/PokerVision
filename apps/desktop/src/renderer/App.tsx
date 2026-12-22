import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CaptureError,
  CaptureEvent,
  CaptureStats,
  CaptureStatus,
  CaptureWindow,
  PermissionState,
  RecordingResult,
} from "../shared/ipc-contract";

const api = window.pokerVision;

type Notice = { id: number; error: CaptureError };

function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined) return "unknown";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const STATUS_LABEL: Record<CaptureStatus, string> = {
  idle: "Idle",
  starting: "Starting capture…",
  previewing: "Previewing (not recording)",
  recording: "Recording",
  stopping: "Stopping…",
};

export function App({ onReview }: { onReview?: (videoPath: string) => void } = {}) {
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const [windows, setWindows] = useState<CaptureWindow[]>([]);
  const [listError, setListError] = useState<CaptureError | null>(null);
  const [loadingWindows, setLoadingWindows] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [status, setStatus] = useState<CaptureStatus>("idle");
  const [activeWindow, setActiveWindow] = useState<CaptureWindow | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [stats, setStats] = useState<CaptureStats | null>(null);
  const [recordingSince, setRecordingSince] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [lastRecording, setLastRecording] = useState<RecordingResult | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const noticeId = useRef(0);

  const addNotice = useCallback((error: CaptureError) => {
    noticeId.current += 1;
    const id = noticeId.current;
    setNotices((list) => [...list.slice(-3), { id, error }]);
  }, []);

  const refreshPermission = useCallback(async () => {
    setPermission(await api.getPermission());
  }, []);

  const refreshWindows = useCallback(async () => {
    setLoadingWindows(true);
    const result = await api.listWindows();
    setLoadingWindows(false);
    if (result.ok) {
      setWindows(result.windows);
      setListError(null);
      setSelectedId((id) => (id !== null && result.windows.some((w) => w.id === id && !w.blockedReason) ? id : null));
    } else {
      setWindows([]);
      setListError(result.error);
      if (result.error.code === "permission_denied") void refreshPermission();
    }
  }, [refreshPermission]);

  useEffect(() => {
    const unsubscribe = api.onCaptureEvent((event: CaptureEvent) => {
      switch (event.type) {
        case "status":
          setStatus(event.status);
          setActiveWindow(event.window ?? null);
          if (event.status === "idle") {
            setPreview(null);
            setStats(null);
            setRecordingSince(null);
          }
          break;
        case "preview":
          setPreview(event.dataUrl);
          break;
        case "stats":
          setStats(event.stats);
          break;
        case "recordingStarted":
          setRecordingSince(Date.now());
          break;
        case "recordingStopped":
          setRecordingSince(null);
          setLastRecording(event.result);
          break;
        case "error":
          addNotice(event.error);
          if (event.error.code === "window_closed") void refreshWindows();
          break;
      }
    });
    return unsubscribe;
  }, [addNotice, refreshWindows]);

  useEffect(() => {
    void (async () => {
      const state = await api.getPermission();
      setPermission(state);
      if (state.granted) await refreshWindows();
    })();
  }, [refreshWindows]);

  useEffect(() => {
    if (recordingSince === null) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [recordingSince]);

  const run = async (action: () => Promise<{ ok: boolean; error?: CaptureError }>) => {
    const result = await action();
    if (!result.ok && result.error) addNotice(result.error);
  };

  const requestPermission = async () => {
    const state = await api.requestPermission();
    setPermission(state);
    if (state.granted) await refreshWindows();
  };

  const busy = status !== "idle";
  const selected = windows.find((w) => w.id === selectedId) ?? null;

  return (
    <div className="app">
      <header className="header">
        <div>
          <h1>PokerVision</h1>
          <p className="subtitle">Window capture and recording</p>
        </div>
        <div className={`status status-${status}`} role="status">
          {status === "recording" && <span className="dot" aria-hidden />}
          {STATUS_LABEL[status]}
        </div>
      </header>

      {notices.length > 0 && (
        <div className="notices">
          {notices.map((n) => (
            <div key={n.id} className="notice" role="alert">
              <strong>{n.error.code.replaceAll("_", " ")}</strong>
              <span>{n.error.message}</span>
              <button type="button" className="link" onClick={() => setNotices((l) => l.filter((x) => x.id !== n.id))}>
                Dismiss
              </button>
            </div>
          ))}
        </div>
      )}

      {permission && !permission.helperAvailable && (
        <section className="card warning">
          <h2>Capture helper unavailable</h2>
          <p>{permission.helperError}</p>
          <p>
            Build it with <code>pnpm --filter @poker-vision/desktop build</code>, then restart the app.
          </p>
        </section>
      )}

      {permission && permission.helperAvailable && !permission.granted && (
        <section className="card warning">
          <h2>Screen Recording permission is needed</h2>
          <p>
            macOS only lets PokerVision see window contents after you allow it. PokerVision captures only the single
            window you select, and records only when you press Record.
          </p>
          <ol>
            <li>
              Click <strong>Request permission</strong>. If macOS shows a prompt, choose <strong>Open System Settings</strong>.
            </li>
            <li>
              In <strong>System Settings → Privacy &amp; Security → Screen &amp; System Audio Recording</strong>, turn on the
              entry for this app. During development it is listed as <strong>Electron</strong>.
            </li>
            <li>
              Quit PokerVision and start it again. macOS applies the permission only after a restart.
            </li>
          </ol>
          <div className="row">
            <button type="button" onClick={requestPermission}>
              Request permission
            </button>
            <button type="button" className="secondary" onClick={() => void api.openPermissionSettings()}>
              Open System Settings
            </button>
            <button type="button" className="secondary" onClick={() => void refreshPermission()}>
              Check again
            </button>
          </div>
        </section>
      )}

      <main className="layout">
        <section className="card windows">
          <div className="row spread">
            <h2>Windows</h2>
            <button type="button" className="secondary" onClick={() => void refreshWindows()} disabled={loadingWindows || busy}>
              {loadingWindows ? "Loading…" : "Refresh"}
            </button>
          </div>
          <p className="hint">
            Select only a window you are authorised to record: the PokerVision simulator or your own test windows.
          </p>
          {listError && <p className="error-text">{listError.message}</p>}
          {!listError && windows.length === 0 && !loadingWindows && <p className="hint">No windows listed yet.</p>}
          <ul className="window-list">
            {windows.map((w) => {
              const blocked = Boolean(w.blockedReason);
              return (
                <li key={w.id}>
                  <button
                    type="button"
                    className={`window-item${selectedId === w.id ? " selected" : ""}${blocked ? " blocked" : ""}`}
                    disabled={blocked || busy}
                    title={w.blockedReason ?? `${w.appName} — ${w.title}`}
                    onClick={() => setSelectedId(w.id)}
                  >
                    <span className="window-app">{w.appName || "Unknown app"}</span>
                    <span className="window-title">{w.title || "(untitled window)"}</span>
                    <span className="window-meta">
                      {w.width}×{w.height} pt{blocked ? " · not authorised" : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card capture">
          <div className="row spread">
            <h2>{activeWindow ? `${activeWindow.appName} — ${activeWindow.title || "(untitled)"}` : "Preview"}</h2>
            {status === "recording" && recordingSince !== null && (
              <span className="rec-timer">● REC {formatDuration((now - recordingSince) / 1000)}</span>
            )}
          </div>

          <div className="preview">
            {preview ? (
              <img src={preview} alt="Live preview of the captured window" />
            ) : (
              <p className="hint">
                {status === "starting" ? "Waiting for the first frame…" : "Select a window and start the preview."}
              </p>
            )}
          </div>

          <dl className="stats">
            <div>
              <dt>Capture FPS</dt>
              <dd>{stats ? stats.fps.toFixed(1) : "–"}</dd>
            </div>
            <div>
              <dt>Resolution</dt>
              <dd>{stats ? `${stats.width}×${stats.height}` : "–"}</dd>
            </div>
            <div>
              <dt>Frames captured</dt>
              <dd>{stats ? stats.framesCaptured : "–"}</dd>
            </div>
            <div>
              <dt>Helper CPU</dt>
              <dd>{stats ? `${stats.helperCpuPercent.toFixed(1)}%` : "–"}</dd>
            </div>
            <div>
              <dt>Frames written</dt>
              <dd>{stats?.recording ? stats.framesWritten : "–"}</dd>
            </div>
            <div>
              <dt>Frames dropped</dt>
              <dd>{stats?.recording ? stats.framesDropped : "–"}</dd>
            </div>
          </dl>
          {stats && stats.secondsSinceLastFrame > 2 && (
            <p className="hint">
              No new frames for {stats.secondsSinceLastFrame.toFixed(0)} s. macOS only sends frames when the window
              changes; a minimised or hidden window sends none.
            </p>
          )}

          <div className="row">
            {status === "idle" ? (
              <button
                type="button"
                disabled={!selected || !permission?.granted}
                onClick={() => selected && void run(() => api.startPreview(selected.id))}
              >
                Start preview
              </button>
            ) : (
              <button
                type="button"
                className="secondary"
                disabled={status === "stopping"}
                onClick={() => void run(() => api.stopPreview())}
              >
                Stop capture
              </button>
            )}
            {status === "recording" ? (
              <button type="button" className="danger" onClick={() => void run(() => api.stopRecording())}>
                Stop recording
              </button>
            ) : (
              <button type="button" className="record" disabled={status !== "previewing"} onClick={() => void run(() => api.startRecording())}>
                Record
              </button>
            )}
          </div>

          {lastRecording && (
            <div className={`recording-result${lastRecording.playable ? "" : " failed"}`}>
              <h3>{lastRecording.playable ? "Recording saved" : "Recording failed"}</h3>
              {lastRecording.error && <p className="error-text">{lastRecording.error}</p>}
              <dl>
                <dt>Video</dt>
                <dd className="path">{lastRecording.videoPath}</dd>
                <dt>Frame timestamps</dt>
                <dd className="path">{lastRecording.timestampsPath}</dd>
                <dt>Duration</dt>
                <dd>{formatDuration(lastRecording.durationSec)} ({lastRecording.durationSec.toFixed(2)} s)</dd>
                <dt>Frames</dt>
                <dd>
                  {lastRecording.framesWritten} written, {lastRecording.framesDropped} dropped
                </dd>
                <dt>Resolution</dt>
                <dd>
                  {lastRecording.width}×{lastRecording.height}
                </dd>
                <dt>Size</dt>
                <dd>{formatBytes(lastRecording.bytes)}</dd>
              </dl>
              {lastRecording.playable && (
                <button type="button" className="secondary" onClick={() => void run(() => api.revealRecording(lastRecording.videoPath))}>
                  Show in Finder
                </button>
              )}
              {lastRecording.playable && onReview && (
                <button type="button" onClick={() => onReview(lastRecording.videoPath)}>
                  Review with card recognition
                </button>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
