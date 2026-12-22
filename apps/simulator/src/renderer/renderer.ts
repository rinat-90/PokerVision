// Draws the table from a visible state. Fixed 1280x800 layout, no animation:
// every state is drawn completely and stays still until the next one.
import type { VisibleCard, VisibleSeat, VisibleState } from "@poker-vision/sim-core";
import type { PlacedNumberOcclusion, RectTuple, RenderMessage, SimulatorApi } from "../shared/ipc";
import { CENTER, DEALER_POS, HERO_CARDS_TOP, OTHER_CARDS_TOP, SEAT_POS, type Occlusion } from "../shared/layout";
import { formatAmount, potLabel, type MoneyFormat, type NumberOcclusion } from "../shared/money";

declare global {
  interface Window {
    simulator: SimulatorApi;
  }
}

const SUIT_SYMBOL = { clubs: "♣", diamonds: "♦", hearts: "♥", spades: "♠" } as const;
let money: MoneyFormat = "chips";
const fmt = (n: number) => formatAmount(n, money);
/** An amount with its field id, so it can be measured (and fade in when it changes). */
const amount = (field: string, text: string) => `<span class="amount" data-field="${field}" data-key="${field}:${text}">${text}</span>`;
/** Labels from the engine are written in chips ("Call 1,200"): rewrite their amounts in the table's format. */
const relabel = (label: string) => label.replace(/\d[\d,]*/g, (m) => fmt(Number(m.replace(/,/g, ""))));
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function card(c: VisibleCard, size: "sm" | "md" | "lg", key: string): string {
  if (c === "back") return `<div class="card back ${size}" data-key="${key}:back"><div class="back-inner"></div></div>`;
  const rank = c.rank === "T" ? "10" : c.rank;
  const red = c.suit === "hearts" || c.suit === "diamonds";
  const suit = SUIT_SYMBOL[c.suit];
  return `<div class="card face ${size} ${red ? "red" : "black"}" data-key="${key}:${c.rank}${c.suit[0]}">
    <span class="rank">${rank}</span><span class="suit-small">${suit}</span><span class="suit-big">${suit}</span></div>`;
}

function seat(s: VisibleSeat, state: VisibleState): string {
  const pos = SEAT_POS[s.seat] as { x: number; y: number };
  const hero = s.seat === state.heroSeat;
  const cls = ["seat", s.folded ? "folded" : "", s.acting ? "acting" : "", s.winner ? "winner" : "", hero ? "hero" : ""].join(" ");
  const cards = s.cards
    ? `<div class="hole ${hero ? "hero-cards" : ""}" data-x="${pos.x}" data-y="${pos.y - (hero ? HERO_CARDS_TOP : OTHER_CARDS_TOP)}">${s.cards
        .map((c, i) => card(c, hero ? "lg" : "sm", `seat-${s.seat}-card-${i}`))
        .join("")}</div>`
    : "";
  const stack = amount(`seat-${s.seat}-stack`, s.allIn && s.stack === 0 ? "All-in" : fmt(s.stack));
  const label = s.label ? `<div class="label ${labelClass(s.label)}" data-x="${pos.x}" data-y="${pos.y + 38}">${esc(relabel(s.label))}</div>` : "";
  const handName = s.handName ? `<div class="hand-name" data-x="${pos.x}" data-y="${pos.y + 66}">${esc(s.handName)}</div>` : "";
  let bet = "";
  if (s.bet > 0) {
    const bx = pos.x + (CENTER.x - pos.x) * 0.42;
    const by = pos.y + (CENTER.y - pos.y) * 0.42;
    const text = fmt(s.bet);
    bet = `<div class="bet" data-x="${bx}" data-y="${by}" data-key="seat-${s.seat}-bet:${text}"><span class="chip"></span><span class="bet-amount"><span class="amount" data-field="seat-${s.seat}-bet">${text}</span></span></div>`;
  }
  return `${cards}<div class="${cls}" data-x="${pos.x}" data-y="${pos.y}">
      <div class="name">${esc(s.name)}</div><div class="stack">${stack}</div>
      ${s.acting ? '<div class="timer"></div>' : ""}
    </div>${label}${handName}${bet}`;
}

function labelClass(label: string): string {
  if (label.startsWith("Wins")) return "win";
  if (label.startsWith("Fold")) return "fold";
  if (label.startsWith("All-in")) return "allin";
  if (label.startsWith("Raise") || label.startsWith("Bet")) return "aggr";
  return "";
}

function occluder(o: Occlusion): string {
  return `<div class="occluder" data-x="${o.x}" data-y="${o.y}" data-w="${o.w}" data-h="${o.h}"><span>i</span></div>`;
}

function render(state: VisibleState, waiting: boolean, occlusions: Occlusion[]): string {
  const board = Array.from({ length: 5 }, (_, i) => {
    const c = state.board[i];
    return c ? card(c, "md", `board-${i}`) : `<div class="card slot md"></div>`;
  }).join("");
  const pots = state.pots.length === 0 ? [0] : state.pots;
  const potText = pots
    .map((p, i) => {
      const field = i === 0 ? "pot-main" : `pot-side-${i}`;
      return `${potLabel(field, pots.length - 1)}${amount(field, fmt(p))}`;
    })
    .join("&nbsp;&nbsp;&nbsp;");
  const dealer = DEALER_POS[state.button] as { x: number; y: number };
  const street = state.street === "complete" ? "Hand complete" : state.street[0]?.toUpperCase() + state.street.slice(1);
  return `
    <div class="header"><span class="brand">PokerVision Simulator</span>
      <span>No-Limit Hold'em ${fmt(state.smallBlind)}/${fmt(state.bigBlind)}</span>
      <span>Hand ${esc(state.handId)}</span><span class="street">${street}</span></div>
    <div class="rail"><div class="felt"></div></div>
    <div class="pot" data-x="${CENTER.x}" data-y="${CENTER.y - 92}">${potText}</div>
    <div class="board" data-x="${CENTER.x}" data-y="${CENTER.y - 44}">${board}</div>
    <div class="total-pot" data-x="${CENTER.x}" data-y="${CENTER.y + 62}">${potLabel("pot-total", 0)}${amount("pot-total", fmt(state.totalPot))}</div>
    <div class="dealer" data-x="${dealer.x}" data-y="${dealer.y}">D</div>
    ${state.seats.map((s) => (s ? seat(s, state) : "")).join("")}
    ${occlusions.map(occluder).join("")}
    ${waiting ? `<div class="waiting"><div class="waiting-box"><div>Select this window in PokerVision and start recording, then deal.</div><button id="deal">Deal</button></div></div>` : ""}
  `;
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const tuple = (r: DOMRect): RectTuple => [round1(r.x), round1(r.y), round1(r.width), round1(r.height)];

/** Text box of an amount: the advance boxes of its characters (not the padded pill around a bet). */
function textRect(el: HTMLElement): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect();
}

/** Places amount occluders from the measured text, so truth knows exactly what is covered. */
function placeNumberOcclusions(occlusions: NumberOcclusion[]): PlacedNumberOcclusion[] {
  const placed: PlacedNumberOcclusion[] = [];
  for (const o of occlusions) {
    const el = root.querySelector<HTMLElement>(`[data-field="${o.field}"]`);
    if (!el) continue;
    const t = textRect(el);
    const pad = 3;
    let x = t.x - pad;
    let w = t.width + 2 * pad;
    if (o.mode === "left") w = t.width * 0.45 + pad;
    else if (o.mode === "right") {
      x = t.x + t.width * 0.55;
      w = t.width * 0.45 + pad;
    } else if (o.mode === "near") {
      // Beside the text, never over it: starts 60% of the text height after its end.
      x = t.right + t.height * 0.6;
      w = Math.max(14, t.height * 0.9);
    }
    const rect: RectTuple = [round1(x), round1(t.y - pad), round1(w), round1(t.height + 2 * pad)];
    const div = document.createElement("div");
    div.className = "occluder number";
    div.style.left = `${rect[0]}px`;
    div.style.top = `${rect[1]}px`;
    div.style.width = `${rect[2]}px`;
    div.style.height = `${rect[3]}px`;
    root.appendChild(div);
    placed.push({ field: o.field, mode: o.mode, rect });
  }
  return placed;
}

const root = document.getElementById("app") as HTMLElement;
let previousCards = new Set<string>();
window.simulator.onState((message: RenderMessage) => {
  money = message.money;
  root.style.filter = message.blurPx > 0 ? `blur(${message.blurPx}px)` : "";
  root.innerHTML = render(message.visible, message.waiting, message.occlusions);
  // Positions are applied through the DOM: the CSP forbids inline style attributes.
  for (const el of root.querySelectorAll<HTMLElement>("[data-x]")) {
    el.style.left = `${el.dataset.x}px`;
    el.style.top = `${el.dataset.y}px`;
    if (el.dataset.w) el.style.width = `${el.dataset.w}px`;
    if (el.dataset.h) el.style.height = `${el.dataset.h}px`;
  }
  // Cards that were not on the table in the previous state fade in (dataset option).
  const current = new Set<string>();
  for (const el of root.querySelectorAll<HTMLElement>("[data-key]")) {
    const key = el.dataset.key as string;
    current.add(key);
    if (message.fadeMs > 0 && !message.waiting && !previousCards.has(key)) {
      el.style.animationDuration = `${message.fadeMs}ms`;
      el.classList.add("fade-in");
    }
  }
  previousCards = current;
  if (message.waiting) {
    document.getElementById("deal")?.addEventListener("click", () => window.simulator.start());
    return;
  }
  const numberOcclusions = placeNumberOcclusions(message.numberOcclusions);
  const fieldRects: Record<string, RectTuple> = {};
  for (const el of root.querySelectorAll<HTMLElement>("[data-field]")) fieldRects[el.dataset.field as string] = tuple(textRect(el));
  // Report the state as painted after the frame that contains it has been produced.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => window.simulator.painted({ stateId: message.stateId, wallClockMs: Date.now(), fieldRects, numberOcclusions })),
  );
});
