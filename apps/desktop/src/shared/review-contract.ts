// IPC types for reviewing a recording with card and amount recognition. Recognition
// results come only from the recording's pixels; the app has no access to any
// simulator data.
import type { RecognitionOutput } from "@poker-vision/card-recognition";
import type { NumbersOutput } from "@poker-vision/numeric-recognition";

export const REVIEW_IPC = {
  openRecording: "review:open-recording",
  openOwnRecording: "review:open-own-recording",
  runRecognition: "review:run-recognition",
  getFrame: "review:get-frame",
  progress: "review:progress",
  initial: "review:initial",
} as const;

export type ReviewError = { code: "cancelled" | "invalid_input" | "not_found" | "decode_failed" | "recognition_failed" | "busy"; message: string };

export type OpenedRecording = {
  path: string;
  name: string;
  frameCount: number;
  width: number;
  height: number;
  durationSec: number;
  /** Frame timestamps (sidecar): pts in the video and wall clock. */
  frames: { frame: number; ptsSec: number; wallClockMs: number }[];
  /** Saved card recognition result, when one exists next to the recording. */
  recognition: RecognitionOutput | null;
  /** Saved amount (pot, stack, bet) recognition result, when one exists next to the recording. */
  numbers: NumbersOutput | null;
};

/** Result of running recognition on the open recording. */
export type ReviewRecognition = { cards: RecognitionOutput; numbers: NumbersOutput };

export type ReviewResult<T> = { ok: true; value: T } | { ok: false; error: ReviewError };
export type ReviewProgress = { phase: "cards" | "amounts"; done: number; total: number };

/** A recording named on the command line (`launch.mjs review <file> [frame] [slot] [--recognize]`). */
export type InitialReview = { opened: ReviewResult<OpenedRecording>; frame: number | null; slot: string | null; recognize: boolean };

export type ReviewApi = {
  initialReview(): Promise<InitialReview | null>;
  openRecording(): Promise<ReviewResult<OpenedRecording>>;
  openOwnRecording(videoPath: string): Promise<ReviewResult<OpenedRecording>>;
  runRecognition(): Promise<ReviewResult<ReviewRecognition>>;
  getFrame(frameIndex: number): Promise<ReviewResult<{ frame: number; dataUrl: string }>>;
  onRecognitionProgress(listener: (p: ReviewProgress) => void): () => void;
};

export function parseFrameIndex(value: unknown, frameCount: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < frameCount ? value : null;
}
