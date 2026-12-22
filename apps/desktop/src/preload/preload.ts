// Exposes the typed PokerVision API to the renderer. Nothing else from
// Electron or Node is reachable from the page.

import { contextBridge, ipcRenderer } from "electron";
import { type CaptureEvent, IPC, type PokerVisionApi } from "../shared/ipc-contract";
import { REVIEW_IPC, type ReviewProgress } from "../shared/review-contract";

const api: PokerVisionApi = {
  getPermission: () => ipcRenderer.invoke(IPC.getPermission),
  requestPermission: () => ipcRenderer.invoke(IPC.requestPermission),
  openPermissionSettings: () => ipcRenderer.invoke(IPC.openPermissionSettings),
  listWindows: () => ipcRenderer.invoke(IPC.listWindows),
  startPreview: (windowId: number) => ipcRenderer.invoke(IPC.startPreview, windowId),
  stopPreview: () => ipcRenderer.invoke(IPC.stopPreview),
  startRecording: () => ipcRenderer.invoke(IPC.startRecording),
  stopRecording: () => ipcRenderer.invoke(IPC.stopRecording),
  revealRecording: (videoPath: string) => ipcRenderer.invoke(IPC.revealRecording, videoPath),
  review: {
    initialReview: () => ipcRenderer.invoke(REVIEW_IPC.initial),
    openRecording: () => ipcRenderer.invoke(REVIEW_IPC.openRecording),
    openOwnRecording: (videoPath: string) => ipcRenderer.invoke(REVIEW_IPC.openOwnRecording, videoPath),
    runRecognition: () => ipcRenderer.invoke(REVIEW_IPC.runRecognition),
    getFrame: (frameIndex: number) => ipcRenderer.invoke(REVIEW_IPC.getFrame, frameIndex),
    onRecognitionProgress: (listener: (p: ReviewProgress) => void) => {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: ReviewProgress) => listener(payload);
      ipcRenderer.on(REVIEW_IPC.progress, wrapped);
      return () => {
        ipcRenderer.removeListener(REVIEW_IPC.progress, wrapped);
      };
    },
  },
  onCaptureEvent: (listener: (event: CaptureEvent) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: CaptureEvent) => listener(payload);
    ipcRenderer.on(IPC.event, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC.event, wrapped);
    };
  },
};

contextBridge.exposeInMainWorld("pokerVision", api);
