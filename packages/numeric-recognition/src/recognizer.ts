// The recognition interface. Any amount reader (the digit-template reader
// here, or a possible Apple Vision OCR reader later) turns one frame into
// field observations with the same meaning: exact integer amounts, explicit
// unknowns with reasons, never a guessed value. Only the template reader
// exists and is evaluated; there is no automatic fallback between readers.
import type { Calibration, RgbImage } from "@poker-vision/card-recognition";
import type { NumberProfile } from "./profile";
import { recognizeNumbers, type FieldObservation } from "./recognize";
import type { NumberTemplateSet } from "./templates";

export interface AmountRecognizer {
  /** Short id written into every output, e.g. "digit-templates". */
  readonly id: string;
  /** Description of the configuration (templates, thresholds) for reports. */
  readonly describe: () => Record<string, unknown>;
  recognizeFrame(image: RgbImage, cal: Calibration): FieldObservation[];
}

export function templateRecognizer(profile: NumberProfile, set: NumberTemplateSet): AmountRecognizer {
  return {
    id: "digit-templates",
    describe: () => ({ source: set.source, createdAt: set.createdAt, thresholds: set.thresholds }),
    recognizeFrame: (image, cal) => recognizeNumbers(image, profile, set, cal),
  };
}
