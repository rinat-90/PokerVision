// Command-line options for the simulator window.
import { MONEY_FORMATS, type MoneyFormat } from "../shared/money";

export type SimOptions = {
  seed: number;
  hands: number;
  scenario: string | null;
  delayMs: number;
  smallBlind: number;
  bigBlind: number;
  stacks: number[] | number;
  hero: number; // 0-based
  button: number; // 0-based, first hand
  outDir: string | null;
  autostartMs: number | null;
  exitWhenDone: boolean;
  /** Probability (0-1) that a table state has one card partly covered by an occluder. */
  occlusions: number;
  /** Fade-in time for newly shown cards, ms (0 = off). */
  fadeMs: number;
  /** How amounts are written: whole chips ("12,345") or cents ("$123.45"). */
  money: MoneyFormat;
  /** Window zoom (scales the whole table and the captured resolution). */
  zoom: number;
  /** Blur over the whole table, CSS px. */
  blurPx: number;
  /** Probability (0-1) that a table state has one amount field covered or partly covered. */
  numberOcclusions: number;
};

export const HELP = `PokerVision Simulator

  pnpm sim [options]

  --seed N          Seed for generated hands (default 1)
  --hands N         Number of generated hands (default 1)
  --scenario ID     Play a scripted scenario instead (e.g. 10-side-pot, or a path to a .json)
  --delay MS        How long each table state stays on screen (default 1500)
  --blinds SB/BB    Blinds (default 50/100)
  --stacks LIST     Starting stack for all seats, or six comma-separated stacks (default 10000)
  --hero SEAT       Hero seat 1-6, whose cards are face up (default 1)
  --button SEAT     Button seat 1-6 for the first hand (default 4)
  --out DIR         Run folder (default ~/Movies/PokerVision/simulator/<run>)
  --autostart MS    Start automatically after MS milliseconds instead of waiting for "Deal"
  --exit-when-done  Close the window 3 s after the last state
  --occlusions P    Dataset option: probability (0-1) that a state has one card partly covered
  --fade MS         Dataset option: newly shown cards and changed amounts fade in over MS milliseconds
  --money FORMAT    How amounts are written: chips (12,345; default) or cents ($123.45)
  --zoom F          Dataset option: window zoom 0.75-1.25 (default 1)
  --blur PX         Dataset option: blur the whole table by PX CSS pixels, 0-2 (default 0)
  --number-occlusions P  Dataset option: probability (0-1) that a state has one amount covered or partly covered
`;

function int(name: string, value: string | undefined, min: number, max: number): number {
  const n = Number(value);
  if (value === undefined || !Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  return n;
}

export function parseOptions(argv: string[]): SimOptions | "help" {
  const o: SimOptions = {
    seed: 1,
    hands: 1,
    scenario: null,
    delayMs: 1500,
    smallBlind: 50,
    bigBlind: 100,
    stacks: 10_000,
    hero: 0,
    button: 3,
    outDir: null,
    autostartMs: null,
    exitWhenDone: false,
    occlusions: 0,
    fadeMs: 0,
    money: "chips",
    zoom: 1,
    blurPx: 0,
    numberOcclusions: 0,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i] as string;
    const next = () => argv[++i];
    switch (flag) {
      case "--help":
      case "-h":
        return "help";
      case "--seed":
        o.seed = int("--seed", next(), 0, 0xffffffff);
        break;
      case "--hands":
        o.hands = int("--hands", next(), 1, 1000);
        break;
      case "--scenario": {
        const v = next();
        if (!v) throw new Error("--scenario needs an id or path");
        o.scenario = v;
        break;
      }
      case "--delay":
        o.delayMs = int("--delay", next(), 200, 60_000);
        break;
      case "--blinds": {
        const m = /^(\d+)\/(\d+)$/.exec(next() ?? "");
        if (!m) throw new Error("--blinds must look like 50/100");
        o.smallBlind = Number(m[1]);
        o.bigBlind = Number(m[2]);
        break;
      }
      case "--stacks": {
        const parts = (next() ?? "").split(",").map((p) => int("--stacks", p.trim(), 1, 1_000_000_000));
        if (parts.length !== 1 && parts.length !== 6) throw new Error("--stacks needs one value or six");
        o.stacks = parts.length === 1 ? (parts[0] as number) : parts;
        break;
      }
      case "--hero":
        o.hero = int("--hero", next(), 1, 6) - 1;
        break;
      case "--button":
        o.button = int("--button", next(), 1, 6) - 1;
        break;
      case "--out": {
        const v = next();
        if (!v) throw new Error("--out needs a folder");
        o.outDir = v;
        break;
      }
      case "--autostart":
        o.autostartMs = int("--autostart", next(), 0, 600_000);
        break;
      case "--occlusions": {
        const v = Number(next());
        if (!Number.isFinite(v) || v < 0 || v > 1) throw new Error("--occlusions must be a number from 0 to 1");
        o.occlusions = v;
        break;
      }
      case "--fade":
        o.fadeMs = int("--fade", next(), 0, 2000);
        break;
      case "--money": {
        const v = next() as MoneyFormat;
        if (!MONEY_FORMATS.includes(v)) throw new Error(`--money must be one of ${MONEY_FORMATS.join(", ")}`);
        o.money = v;
        break;
      }
      case "--zoom": {
        const v = Number(next());
        if (!Number.isFinite(v) || v < 0.75 || v > 1.25) throw new Error("--zoom must be a number from 0.75 to 1.25");
        o.zoom = v;
        break;
      }
      case "--blur": {
        const v = Number(next());
        if (!Number.isFinite(v) || v < 0 || v > 2) throw new Error("--blur must be a number from 0 to 2");
        o.blurPx = v;
        break;
      }
      case "--number-occlusions": {
        const v = Number(next());
        if (!Number.isFinite(v) || v < 0 || v > 1) throw new Error("--number-occlusions must be a number from 0 to 1");
        o.numberOcclusions = v;
        break;
      }
      case "--exit-when-done":
        o.exitWhenDone = true;
        break;
      default:
        // Electron and Chromium add their own switches; ignore anything unknown that looks like one.
        if (!flag.startsWith("-")) break;
        if (flag.startsWith("--") && flag.includes("=")) break;
        throw new Error(`Unknown option ${flag}. Run with --help.`);
    }
  }
  return o;
}
