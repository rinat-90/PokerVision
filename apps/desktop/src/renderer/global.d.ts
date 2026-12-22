import type { PokerVisionApi } from "../shared/ipc-contract";

declare global {
  interface Window {
    pokerVision: PokerVisionApi;
  }
}
