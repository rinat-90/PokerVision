// Electron main process: one window, a locked-down renderer, and a narrow,
// validated IPC surface for window capture.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { BrowserWindow, app, dialog, ipcMain, session, shell } from "electron";
import {
  type CaptureEvent,
  type CommandResult,
  IPC,
  parseRecordingPath,
  parseWindowId,
} from "../shared/ipc-contract";
import { CaptureService } from "./capture-service";
import { REVIEW_IPC } from "../shared/review-contract";
import { ReviewService } from "./review-service";

const SCREEN_RECORDING_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";

let mainWindow: BrowserWindow | null = null;
let quitting = false;

const appDir = app.getAppPath();
const capture = new CaptureService({
  helperPath: join(appDir, "build", "pv-capture"),
  recordingsDir: join(app.getPath("videos"), "PokerVision"),
  ownPid: process.pid,
  // Fragmented QuickTime: a recording interrupted by a crash or forced kill
  // stays playable up to the last 2-second fragment (verified 2026-12-08).
  container: "mov",
  fragmentSeconds: 2,
  emit: (event: CaptureEvent) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.event, event);
  },
});

// ffmpeg is used to read recordings for review. Apps started from Finder do not
// inherit the shell PATH, so the usual Homebrew locations are added.
const toolPath = ["/opt/homebrew/bin", "/usr/local/bin", process.env.PATH ?? ""].join(":");
const tool = (name: string) => ["/opt/homebrew/bin", "/usr/local/bin"].map((d) => join(d, name)).find((p) => existsSync(p)) ?? name;
const recognitionDir = join(appDir, "..", "..", "packages", "card-recognition");
const numbersDir = join(appDir, "..", "..", "packages", "numeric-recognition");
const review = new ReviewService({
  workerCommand: {
    exec: process.execPath,
    script: join(appDir, "dist", "recognition", "worker.cjs"),
    env: { ELECTRON_RUN_AS_NODE: "1", PATH: toolPath, HOME: process.env.HOME ?? "" },
  },
  profilePath: join(recognitionDir, "profiles", "sim-table-v1.json"),
  templatesPath: join(recognitionDir, "templates", "sim-table-v1.json"),
  numberProfilePath: join(numbersDir, "profiles", "sim-table-v1-numbers.json"),
  numberTemplatesPath: join(numbersDir, "templates", "sim-table-v1-numbers.json"),
  ffmpeg: tool("ffmpeg"),
  ffprobe: tool("ffprobe"),
  onProgress: (p) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(REVIEW_IPC.progress, p);
  },
});

const argValue = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
let initialReview: { path: string; frame: number | null; slot: string | null; recognize: boolean } | null = argValue("review")
  ? {
      path: argValue("review") as string,
      frame: argValue("frame") !== null ? Number(argValue("frame")) : null,
      slot: argValue("slot"),
      recognize: process.argv.includes("--recognize"),
    }
  : null;

const invalid = (message: string): CommandResult => ({ ok: false, error: { code: "invalid_input", message } });

function registerIpc(): void {
  // Only our own page may call these handlers.
  const fromOurWindow = (event: Electron.IpcMainInvokeEvent) =>
    mainWindow !== null && event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame;

  const handle = (channel: string, fn: (...args: unknown[]) => unknown) => {
    ipcMain.handle(channel, (event, ...args) => {
      if (!fromOurWindow(event)) throw new Error("Rejected IPC from an unknown sender");
      return fn(...args);
    });
  };

  handle(IPC.getPermission, () => capture.getPermission());
  handle(IPC.requestPermission, () => capture.requestPermission());
  handle(IPC.openPermissionSettings, () => shell.openExternal(SCREEN_RECORDING_SETTINGS_URL));
  handle(IPC.listWindows, () => capture.listWindows());
  handle(IPC.startPreview, (windowId) => {
    const id = parseWindowId(windowId);
    return id === null ? invalid("windowId must be a positive integer") : capture.startPreview(id);
  });
  handle(IPC.stopPreview, () => capture.stopPreview());
  handle(IPC.startRecording, () => capture.startRecording());
  handle(IPC.stopRecording, () => capture.stopRecording());
  handle(IPC.revealRecording, (videoPath) => {
    const path = parseRecordingPath(videoPath);
    if (path === null || !capture.isOwnRecording(path)) return invalid("Unknown recording");
    shell.showItemInFolder(path);
    return { ok: true };
  });

  // Review: only files the user picks in the open dialog, or this app's own recordings.
  handle(REVIEW_IPC.openRecording, async () => {
    if (!mainWindow) return { ok: false, error: { code: "invalid_input", message: "No window" } };
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: "Open a recording",
      defaultPath: join(app.getPath("videos"), "PokerVision"),
      filters: [{ name: "Recordings", extensions: ["mov", "mp4"] }],
      properties: ["openFile"],
    });
    const path = picked.filePaths[0];
    if (picked.canceled || !path) return { ok: false, error: { code: "cancelled", message: "Cancelled" } };
    return review.open(path);
  });
  handle(REVIEW_IPC.openOwnRecording, (videoPath) => {
    const path = parseRecordingPath(videoPath);
    if (path === null || !capture.isOwnRecording(path)) return { ok: false, error: { code: "invalid_input", message: "Unknown recording" } };
    return review.open(path);
  });
  handle(REVIEW_IPC.initial, async () => {
    // Given once: a recording named on the command line by the person launching the app.
    const req = initialReview;
    initialReview = null;
    if (!req) return null;
    return { opened: await review.open(req.path), frame: req.frame, slot: req.slot, recognize: req.recognize };
  });
  handle(REVIEW_IPC.runRecognition, () => review.recognize());
  handle(REVIEW_IPC.getFrame, (frameIndex) => review.frame(frameIndex));
}

function lockDownSession(): void {
  const ses = session.defaultSession;
  // No network access: the renderer is loaded from disk and needs nothing else.
  ses.webRequest.onBeforeRequest((details, callback) => {
    const allowed = details.url.startsWith("file://") || details.url.startsWith("devtools://") || details.url.startsWith("data:");
    callback({ cancel: !allowed });
  });
  // The renderer never needs camera, microphone, notifications, etc.
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: "PokerVision",
    backgroundColor: "#101418",
    show: false,
    webPreferences: {
      preload: join(appDir, "dist", "preload", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  });

  const contents = mainWindow.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());

  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  void mainWindow.loadFile(join(appDir, "dist", "renderer", "index.html"));
}

// One instance only, so two apps never fight over capture.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    app.setName("PokerVision");
    lockDownSession();
    registerIpc();
    createWindow();
  });

  // Capture never continues without the window: closing it stops capture and quits.
  app.on("window-all-closed", () => app.quit());

  app.on("before-quit", (event) => {
    if (quitting || capture.getStatus() === "idle") return;
    event.preventDefault();
    quitting = true;
    void capture.dispose().finally(() => app.quit());
  });
}
