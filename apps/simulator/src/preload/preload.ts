import { contextBridge, ipcRenderer } from "electron";
import { IPC, type PaintedMessage, type RenderMessage, type SimulatorApi } from "../shared/ipc";

const api: SimulatorApi = {
  onState: (handler) => {
    ipcRenderer.on(IPC.state, (_event, message: RenderMessage) => handler(message));
  },
  painted: (message: PaintedMessage) => ipcRenderer.send(IPC.painted, message),
  start: () => ipcRenderer.send(IPC.start),
};
contextBridge.exposeInMainWorld("simulator", api);
