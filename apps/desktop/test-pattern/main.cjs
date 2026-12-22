// A harmless, authorised window to capture while verifying the desktop app:
// a moving pattern with a frame counter and clock. Not a poker simulator.
const { app, BrowserWindow } = require("electron");
const { join } = require("node:path");

app.setName("PokerVision Test Pattern");
app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 960,
    height: 600,
    title: "PokerVision Test Pattern",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(join(__dirname, "index.html"));
});
app.on("window-all-closed", () => app.quit());
