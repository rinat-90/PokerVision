// Builds a run (all hands and their table states) and writes the evaluation
// files. Pure Node: no Electron, so it can be tested.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import {
  generatedSetup,
  handHistory,
  handHistoryText,
  playGenerated,
  playScenario,
  scenarioSetup,
  type Hand,
  type ScenarioFile,
  type TableEvent,
} from "@poker-vision/sim-core";
import { createRng, deriveSeed, type TableEvent as Ev } from "@poker-vision/sim-core";
import type { PaintedMessage } from "../shared/ipc";
import { slotRect, type Occlusion } from "../shared/layout";
import { numberFields, type NumberOcclusion, type NumberOcclusionMode } from "../shared/money";
import type { SimOptions } from "./options";

export const LAYOUT = { id: "table-v1", width: 1280, height: 800 } as const;
export const SIMULATOR_VERSION = "0.1.0";

export type RunState = {
  stateId: number;
  handId: string;
  eventIndex: number;
  event: TableEvent;
  durationMs: number;
  occlusions: Occlusion[];
  numberOcclusions: NumberOcclusion[];
};

export type Run = {
  runId: string;
  hands: Hand[];
  states: RunState[];
  scenario: ScenarioFile | null;
};

const DURATION_FACTOR: Partial<Record<TableEvent["type"], number>> = { handStart: 1, deal: 1, showdown: 2, payout: 2.5 };

export function resolveScenario(idOrPath: string, scenariosDir: string): ScenarioFile {
  const candidates = [idOrPath, join(scenariosDir, idOrPath), join(scenariosDir, `${idOrPath}.json`)];
  const file = candidates.find((c) => c.endsWith(".json") && existsSync(c));
  if (!file) throw new Error(`Scenario not found: ${idOrPath} (looked in ${scenariosDir})`);
  return JSON.parse(readFileSync(file, "utf8")) as ScenarioFile;
}

export function buildRun(options: SimOptions, scenariosDir: string, now = new Date()): Run {
  const stamp = now.toISOString().replace(/[:T]/g, "-").slice(0, 19);
  let hands: Hand[];
  let scenario: ScenarioFile | null = null;
  let runId: string;
  if (options.scenario) {
    scenario = resolveScenario(options.scenario, scenariosDir);
    hands = [playScenario(scenario)];
    runId = `run-${stamp}-scenario-${scenario.id}`;
  } else {
    const table = {
      seed: options.seed,
      hands: options.hands,
      smallBlind: options.smallBlind,
      bigBlind: options.bigBlind,
      startingStacks: options.stacks,
      heroSeat: options.hero,
      firstButton: options.button,
    };
    hands = Array.from({ length: options.hands }, (_, i) => playGenerated(generatedSetup(table, i)));
    runId = `run-${stamp}-seed-${options.seed}`;
  }
  const states: RunState[] = [];
  for (const hand of hands)
    hand.events.forEach((event, eventIndex) =>
      states.push({
        stateId: states.length,
        handId: hand.setup.handId,
        eventIndex,
        event,
        durationMs: Math.round(options.delayMs * (DURATION_FACTOR[event.type] ?? 1)),
        occlusions: occlusionsFor(event, options, states.length),
        numberOcclusions: numberOcclusionsFor(event, options, states.length),
      }),
    );
  return { runId, hands, states, scenario };
}

/** Card slots that show a card (face up or down) in a state. */
export function cardSlots(event: Ev): { slot: string; faceUp: boolean }[] {
  const out: { slot: string; faceUp: boolean }[] = [];
  event.visible.board.forEach((_, i) => out.push({ slot: `board-${i}`, faceUp: true }));
  for (const s of event.visible.seats)
    s?.cards?.forEach((c, i) => out.push({ slot: `seat-${s.seat}-card-${i}`, faceUp: c !== "back" }));
  return out;
}

/** Deterministic occluders for the dataset option --occlusions. */
function occlusionsFor(event: Ev, options: SimOptions, stateId: number): Occlusion[] {
  if (options.occlusions <= 0) return [];
  const rng = createRng(deriveSeed(options.seed ^ 0x5eed, stateId));
  if (rng.next() >= options.occlusions) return [];
  const slots = cardSlots(event);
  if (slots.length === 0) return [];
  const faceUp = slots.filter((s) => s.faceUp);
  const pool = faceUp.length > 0 && rng.next() < 0.85 ? faceUp : slots;
  const target = pool[rng.int(pool.length)] as { slot: string };
  const r = slotRect(target.slot, event.visible.heroSeat);
  if (rng.next() < 0.65) {
    // Covers the top-left index (rank and small suit) and possibly more.
    const w = Math.round(r.w * (0.5 + 0.5 * rng.next())) + 6;
    const h = Math.round(r.h * (0.55 + 0.45 * rng.next())) + 6;
    return [{ slot: target.slot, x: r.x - 6, y: r.y - 6, w, h, coversIndex: true }];
  }
  // Covers only the lower-right part; the index stays visible.
  return [{ slot: target.slot, x: r.x + Math.round(r.w * 0.5), y: r.y + Math.round(r.h * 0.62), w: Math.round(r.w * 0.5), h: Math.round(r.h * 0.38), coversIndex: false }];
}

const NUMBER_MODES: NumberOcclusionMode[] = ["all", "all", "left", "right", "near"];

/** Deterministic amount occluders for the dataset option --number-occlusions. */
function numberOcclusionsFor(event: Ev, options: SimOptions, stateId: number): NumberOcclusion[] {
  if (options.numberOcclusions <= 0) return [];
  const rng = createRng(deriveSeed(options.seed ^ 0x0cc1, stateId));
  if (rng.next() >= options.numberOcclusions) return [];
  const fields = numberFields(event.visible, options.money).filter((f) => f.amount !== null);
  if (fields.length === 0) return [];
  // Bets are rarer than stacks and pots, so they are picked more often.
  const weighted = fields.flatMap((f) => (f.kind === "bet" ? [f, f, f] : [f]));
  const target = weighted[rng.int(weighted.length)] as { field: string };
  return [{ field: target.field, mode: NUMBER_MODES[rng.int(NUMBER_MODES.length)] as NumberOcclusionMode }];
}

export type RunFiles = { dir: string; truth: string; manifest: string; historyJson: string; historyText: string };

/** Writes manifest and hand histories (evaluation-only files) and returns the paths. */
export function writeRunFiles(run: Run, options: SimOptions, baseDir: string): RunFiles {
  const dir = options.outDir ? (isAbsolute(options.outDir) ? options.outDir : resolve(options.outDir)) : join(baseDir, run.runId);
  mkdirSync(dir, { recursive: true });
  const files: RunFiles = {
    dir,
    truth: join(dir, "truth.ndjson"),
    manifest: join(dir, "manifest.json"),
    historyJson: join(dir, "hand-history.json"),
    historyText: join(dir, "hand-history.txt"),
  };
  if (existsSync(files.truth)) throw new Error(`Run folder already has a truth file: ${files.truth}`);
  const histories = run.hands.map(handHistory);
  writeFileSync(
    files.manifest,
    `${JSON.stringify(
      {
        runId: run.runId,
        simulatorVersion: SIMULATOR_VERSION,
        layout: LAYOUT,
        windowTitle: "PokerVision Simulator",
        options: { ...options, outDir: undefined },
        scenario: run.scenario ? { id: run.scenario.id, title: run.scenario.title, expected: run.scenario.expected } : null,
        hands: histories.map((h) => h.handId),
        states: run.states.length,
        createdAt: new Date().toISOString(),
        note: "Evaluation-only files. Recognition code must never read this folder.",
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(files.historyJson, `${JSON.stringify(histories, null, 2)}\n`);
  writeFileSync(files.historyText, histories.map(handHistoryText).join("\n"));
  writeFileSync(files.truth, "");
  return files;
}

/** One ground-truth line, written once the state is on screen. */
export function truthLine(state: RunState, wallClockMs: number, painted: Omit<PaintedMessage, "stateId" | "wallClockMs"> = {}, options?: Pick<SimOptions, "money">): string {
  const placed = painted.numberOcclusions ?? [];
  const fields = numberFields(state.event.visible, options?.money ?? "chips").map((f) => {
    const occ = placed.find((o) => o.field === f.field);
    return {
      ...f,
      rect: painted.fieldRects?.[f.field] ?? null,
      // "near" occluders sit next to the text without touching it.
      covered: occ ? occ.mode !== "near" : false,
      occlusion: occ ?? null,
    };
  });
  return `${JSON.stringify({
    stateId: state.stateId,
    handId: state.handId,
    eventIndex: state.eventIndex,
    type: state.event.type,
    description: state.event.description,
    ...(state.event.action ? { action: state.event.action } : {}),
    wallClockMs,
    plannedDurationMs: state.durationMs,
    occlusions: state.occlusions,
    money: options?.money ?? "chips",
    numberFields: fields,
    visible: state.event.visible,
    hidden: state.event.hidden,
  })}\n`;
}
