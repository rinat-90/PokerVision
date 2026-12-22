// Simulator main process. It plays a prepared run state by state: send the
// visible state to the renderer, wait until the renderer reports it painted,
// write the ground-truth line with that time, wait the state's duration, next.
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { BrowserWindow, app, ipcMain, session } from "electron";
import { IPC, parsePainted, type PaintedMessage, type RenderMessage } from "../shared/ipc";
import { HELP, parseOptions, type SimOptions } from "./options";
import { buildRun, LAYOUT, truthLine, writeRunFiles, type Run, type RunFiles } from "./run";

let win: BrowserWindow | null = null;
let options: SimOptions;
let run: Run;
let files: RunFiles;
let current = -1;
let started = false;
let timer: NodeJS.Timeout | null = null;

function fail(message: string): never {
  console.error(`PokerVision Simulator: ${message}`);
  app.exit(2);
  throw new Error(message);
}

// Keep painting when the window is covered by other windows: Chromium otherwise
// stops drawing occluded windows, and the capture would miss table states.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");

try {
  const parsed = parseOptions(process.argv.slice(app.isPackaged ? 1 : 2));
  if (parsed === "help") {
    console.log(HELP);
    app.exit(0);
  } else options = parsed;
} catch (error) {
  fail((error as Error).message);
}

function send(message: RenderMessage) {
  if (win && !win.isDestroyed()) win.webContents.send(IPC.state, message);
}

function showState(index: number) {
  current = index;
  const state = run.states[index];
  if (!state) return finish();
  send({
    stateId: state.stateId,
    visible: state.event.visible,
    waiting: false,
    occlusions: state.occlusions,
    fadeMs: options.fadeMs,
    money: options.money,
    numberOcclusions: state.numberOcclusions,
    blurPx: options.blurPx,
  });
}

function onPainted(msg: PaintedMessage) {
  const state = run.states[current];
  if (!state) return;
  const { stateId: _s, wallClockMs, ...painted } = msg;
  appendFileSync(files.truth, truthLine(state, wallClockMs, painted, options));
  timer = setTimeout(() => showState(current + 1), state.durationMs);
}

function finish() {
  appendFileSync(files.truth, `${JSON.stringify({ type: "runComplete", wallClockMs: Date.now(), states: run.states.length })}\n`);
  console.log(`Run complete: ${run.states.length} states. Ground truth: ${files.truth}`);
  if (options.exitWhenDone) setTimeout(() => app.quit(), 3000);
}

function start() {
  if (started) return;
  started = true;
  console.log(`Starting run ${run.runId}`);
  showState(0);
}

app.whenReady().then(() => {
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !(details.url.startsWith("file://") || details.url.startsWith("devtools://")) }));
  ses.setPermissionRequestHandler((_wc, _p, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);

  try {
    run = buildRun(options, join(app.getAppPath(), "..", "..", "packages", "sim-core", "scenarios"));
    files = writeRunFiles(run, options, join(app.getPath("videos"), "PokerVision", "simulator"));
  } catch (error) {
    fail((error as Error).message);
  }
  console.log(`Run folder: ${files.dir}`);
  console.log(`${run.hands.length} hand(s), ${run.states.length} table states, ${options.delayMs} ms per state`);

  win = new BrowserWindow({
    width: Math.round(LAYOUT.width * options.zoom),
    height: Math.round(LAYOUT.height * options.zoom),
    useContentSize: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    title: "PokerVision Simulator",
    backgroundColor: "#10161c",
    show: false,
    webPreferences: {
      preload: join(__dirname, "..", "preload", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.on("page-title-updated", (event) => event.preventDefault());
  win.once("ready-to-show", () => win?.show());
  win.on("closed", () => {
    win = null;
    if (timer) clearTimeout(timer);
    app.quit();
  });

  const fromOurWindow = (event: Electron.IpcMainEvent) => win !== null && event.sender === win.webContents;
  ipcMain.on(IPC.start, (event) => {
    if (fromOurWindow(event)) start();
  });
  ipcMain.on(IPC.painted, (event, value: unknown) => {
    if (!fromOurWindow(event) || !started) return;
    const msg = parsePainted(value, run.states[current]?.stateId ?? -1, Date.now());
    if (msg) onPainted(msg);
  });

  win.webContents.once("did-finish-load", () => {
    win?.webContents.setZoomFactor(options.zoom);
    const first = run.states[0];
    if (first)
      send({ stateId: -1, visible: first.event.visible, waiting: true, occlusions: [], fadeMs: 0, money: options.money, numberOcclusions: [], blurPx: options.blurPx });
    if (options.autostartMs !== null) setTimeout(start, options.autostartMs);
  });
  void win.loadFile(join(__dirname, "..", "renderer", "index.html"));
});

app.on("window-all-closed", () => app.quit());
