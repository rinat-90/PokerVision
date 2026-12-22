import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RecognitionOutput } from "@poker-vision/card-recognition";
import type { NumbersOutput } from "@poker-vision/numeric-recognition";
import type { InitialReview, OpenedRecording, ReviewError, ReviewProgress } from "../shared/review-contract";

type VisualState = RecognitionOutput["states"][number];
type SlotObs = VisualState["slots"][number];
type AmountState = NumbersOutput["states"][number];
type AmountObs = AmountState["fields"][number];

/** Index of the last state that starts at or before the frame (-1 if none). */
function stateAt<T extends { firstFrame: number }>(states: T[], frame: number): number {
  let lo = 0;
  let hi = states.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((states[mid] as T).firstFrame <= frame) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

export function amountLabel(o: Pick<AmountObs, "state" | "amount" | "reason">): string {
  if (o.state === "read" && o.amount) return o.amount.text;
  if (o.state === "empty") return "empty";
  return "unknown";
}
const amountClass = (o: AmountObs) => (o.state === "read" ? "identified" : o.state === "empty" ? "empty" : "unknown");

const api = window.pokerVision.review;
const SUIT = { c: "♣", d: "♦", h: "♥", s: "♠" } as const;
const RED = new Set(["d", "h"]);

export function cardLabel(code: string | null): string {
  if (!code) return "?";
  const rank = code[0] === "T" ? "10" : code[0];
  return `${rank}${SUIT[code[1] as keyof typeof SUIT] ?? "?"}`;
}

function boxClass(o: SlotObs): string {
  if (o.reason?.startsWith("duplicate")) return "conflict";
  if (o.card) return "identified";
  if (o.state === "faceDown") return "facedown";
  if (o.state === "empty") return "empty";
  return "unknown";
}

function stateLabel(o: SlotObs): string {
  if (o.card) return "identified";
  return { faceUp: "face up, unknown", faceDown: "face down", empty: "empty", unclear: "unclear" }[o.state];
}

const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour12: false }) + `.${String(ms % 1000).padStart(3, "0")}`;
const num = (v: number | null, d = 3) => (v === null ? "–" : v.toFixed(d));

export function Review({ initialPath, initial }: { initialPath: string | null; initial: InitialReview | null }) {
  const [rec, setRec] = useState<OpenedRecording | null>(null);
  const [recognition, setRecognition] = useState<RecognitionOutput | null>(null);
  const [numbers, setNumbers] = useState<NumbersOutput | null>(null);
  const [selectedField, setSelectedField] = useState<string | null>(null);
  const [showAmounts, setShowAmounts] = useState(true);
  const [error, setError] = useState<ReviewError | null>(null);
  const [frameIndex, setFrameIndex] = useState(0);
  const [image, setImage] = useState<{ frame: number; dataUrl: string } | null>(null);
  const [progress, setProgress] = useState<ReviewProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [showEmpty, setShowEmpty] = useState(false);
  const wanted = useRef(0);

  const opened = useCallback((r: { ok: true; value: OpenedRecording } | { ok: false; error: ReviewError }) => {
    if (!r.ok) {
      if (r.error.code !== "cancelled") setError(r.error);
      return;
    }
    setError(null);
    setRec(r.value);
    setRecognition(r.value.recognition);
    setNumbers(r.value.numbers);
    setFrameIndex(0);
    setSelectedSlot(null);
    setSelectedField(null);
  }, []);

  useEffect(() => api.onRecognitionProgress(setProgress), []);
  useEffect(() => {
    if (initialPath) void api.openOwnRecording(initialPath).then(opened);
  }, [initialPath, opened]);
  useEffect(() => {
    if (!initial) return;
    opened(initial.opened);
    if (initial.opened.ok && initial.frame !== null) setFrameIndex(Math.max(0, Math.min(initial.opened.value.frameCount - 1, initial.frame)));
    if (initial.slot) setSelectedSlot(initial.slot);
    if (initial.opened.ok && initial.recognize) void runRecognitionRef.current();
  }, [initial, opened]);

  // Load the frame image; only the latest request is shown.
  useEffect(() => {
    if (!rec) return;
    wanted.current = frameIndex;
    const t = setTimeout(() => {
      void api.getFrame(frameIndex).then((r) => {
        if (r.ok && r.value.frame === wanted.current) setImage(r.value);
        else if (!r.ok) setError(r.error);
      });
    }, 40);
    return () => clearTimeout(t);
  }, [rec, frameIndex]);

  const states = recognition?.states ?? [];
  const stateIdx = useMemo(() => stateAt(states, frameIndex), [states, frameIndex]);
  const amountStates = numbers?.states ?? [];
  const amountIdx = useMemo(() => stateAt(amountStates, frameIndex), [amountStates, frameIndex]);
  const amountState = amountIdx >= 0 ? (amountStates[amountIdx] as AmountState) : null;
  const findAmountState = (test: (s: AmountState) => boolean) => {
    for (let i = amountIdx + 1; i < amountStates.length; i++) if (test(amountStates[i] as AmountState)) return amountStates[i] as AmountState;
    return null;
  };
  const state = stateIdx >= 0 ? (states[stateIdx] as VisualState) : null;
  const frameTime = rec?.frames[frameIndex];

  const findState = useCallback(
    (from: number, dir: 1 | -1, test: (s: VisualState) => boolean) => {
      for (let i = from + dir; i >= 0 && i < states.length; i += dir) if (test(states[i] as VisualState)) return states[i] as VisualState;
      return null;
    },
    [states],
  );
  const hasUnknown = (s: VisualState) => s.slots.some((o) => !o.card && (o.state === "faceUp" || o.state === "unclear"));
  const contradictionFrames = useMemo(() => new Set((recognition?.temporal.contradictions ?? []).map((c) => c.frame)), [recognition]);

  const go = (f: number | undefined) => {
    if (rec && f !== undefined) setFrameIndex(Math.max(0, Math.min(rec.frameCount - 1, f)));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!rec || e.target instanceof HTMLInputElement) return;
      if (e.key === "ArrowRight") go(e.shiftKey ? findState(stateIdx, 1, () => true)?.firstFrame : frameIndex + 1);
      if (e.key === "ArrowLeft") go(e.shiftKey ? findState(stateIdx, -1, () => true)?.firstFrame : frameIndex - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const runRecognitionRef = useRef<() => Promise<void>>(async () => {});
  const runRecognition = async () => {
    setRunning(true);
    setProgress(null);
    setError(null);
    const r = await api.runRecognition();
    setRunning(false);
    if (r.ok) {
      setRecognition(r.value.cards);
      setNumbers(r.value.numbers);
    } else setError(r.error);
  };
  runRecognitionRef.current = runRecognition;

  const selected = state?.slots.find((o) => o.slot === selectedSlot) ?? null;
  const selectedAmount = amountState?.fields.find((o) => o.field === selectedField) ?? null;
  const amountSummary = useMemo(() => {
    if (!numbers) return null;
    const obs = numbers.states.flatMap((s) => s.fields);
    return { read: obs.filter((o) => o.state === "read").length, unknown: obs.filter((o) => o.state === "unknown").length };
  }, [numbers]);
  const summary = useMemo(() => {
    if (!recognition) return null;
    const obs = recognition.states.flatMap((s) => s.slots);
    return {
      faceUp: obs.filter((o) => o.state === "faceUp").length,
      identified: obs.filter((o) => o.card).length,
      unknown: obs.filter((o) => !o.card && (o.state === "faceUp" || o.state === "unclear")).length,
    };
  }, [recognition]);

  return (
    <main className="review">
      <section className="card review-bar">
        <div className="row">
          <button type="button" onClick={() => void api.openRecording().then(opened)}>
            Open recording…
          </button>
          <button type="button" className="secondary" disabled={!rec || running} onClick={() => void runRecognition()}>
            {running
              ? `Recognising ${progress?.phase ?? "cards"}… ${progress ? `${progress.done}/${progress.total} frames` : ""}`
              : recognition || numbers
                ? "Run recognition again"
                : "Run card and amount recognition"}
          </button>
          {rec && (
            <span className="hint">
              {rec.name} · {rec.frameCount} frames · {rec.width}×{rec.height} · {rec.durationSec.toFixed(1)} s
            </span>
          )}
        </div>
        {error && <p className="error-text">{error.message}</p>}
        {rec && !recognition && !running && <p className="hint">No recognition result for this recording yet. Run recognition to analyse its frames.</p>}
        {rec && recognition && !numbers && !running && <p className="hint">No amount recognition for this recording yet. Run recognition again to read pots, stacks and bets.</p>}
        {recognition && summary && (
          <p className="hint">
            {recognition.states.length} distinct visual states · {summary.identified} card readings · {summary.unknown} unknown · {recognition.temporal.events.length} events ·{" "}
            {recognition.temporal.contradictions.length} contradictions · processed at {recognition.performance.framesPerSecond.toFixed(1)} frames/s · templates thresholds rank ≥{" "}
            {recognition.templates.thresholds.rank.minScore}/{recognition.templates.thresholds.rank.minMargin}, suit ≥ {recognition.templates.thresholds.suit.minScore}/
            {recognition.templates.thresholds.suit.minMargin}
          </p>
        )}
        {numbers && amountSummary && (
          <p className="hint">
            Amounts: {numbers.states.length} visual states · {amountSummary.read} readings · {amountSummary.unknown} unknown · {numbers.timeline.events.length} events ·{" "}
            {numbers.timeline.flickers.length} flickers · processed at {numbers.performance.framesPerSecond.toFixed(1)} frames/s · glyph score ≥ {numbers.templates.thresholds.minScore}, margin ≥{" "}
            {numbers.templates.thresholds.minMargin}, centring ≤ {numbers.templates.thresholds.maxCenterOffset} pt
          </p>
        )}
      </section>

      {rec && (
        <div className="review-layout">
          <section className="card review-frame">
            <div className="row nav">
              <button type="button" className="secondary" onClick={() => go(findState(stateIdx, -1, () => true)?.firstFrame)} title="Previous visual state (Shift+←)">
                ⏮ State
              </button>
              <button type="button" className="secondary" onClick={() => go(frameIndex - 1)} title="Previous frame (←)">
                ◀ Frame
              </button>
              <input type="range" min={0} max={rec.frameCount - 1} value={frameIndex} onChange={(e) => go(Number(e.target.value))} />
              <button type="button" className="secondary" onClick={() => go(frameIndex + 1)} title="Next frame (→)">
                Frame ▶
              </button>
              <button type="button" className="secondary" onClick={() => go(findState(stateIdx, 1, () => true)?.firstFrame)} title="Next visual state (Shift+→)">
                State ⏭
              </button>
            </div>
            <div className="row nav">
              <button type="button" className="secondary" disabled={!recognition} onClick={() => go(findState(stateIdx, 1, hasUnknown)?.firstFrame)}>
                Next unknown card
              </button>
              <button type="button" className="secondary" disabled={!recognition} onClick={() => go(findState(stateIdx, 1, (s) => s.duplicates.length > 0 || contradictionFrames.has(s.firstFrame))?.firstFrame)}>
                Next contradiction
              </button>
              <button type="button" className="secondary" disabled={!numbers} onClick={() => go(findAmountState((s) => s.fields.some((o) => o.state === "unknown"))?.firstFrame)}>
                Next unknown amount
              </button>
              <label className="hint">
                <input type="checkbox" checked={showAmounts} onChange={(e) => setShowAmounts(e.target.checked)} /> show amounts
              </label>
              <label className="hint">
                <input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} /> show empty slots
              </label>
              <span className="hint frame-info">
                Frame {frameIndex}
                {frameTime && ` · ${frameTime.ptsSec.toFixed(3)} s · ${fmtTime(frameTime.wallClockMs)}`}
                {state && ` · state ${state.index} (frames ${state.firstFrame}–${state.lastFrame})`}
                {amountState && ` · amount state ${amountState.index}`}
              </span>
            </div>
            <div className="frame-view">
              {image ? <img src={image.dataUrl} alt={`Recorded frame ${image.frame}`} /> : <p className="hint">Loading frame…</p>}
              {image &&
                state &&
                state.slots
                  .filter((o) => showEmpty || o.state !== "empty")
                  .map((o) => (
                    <button
                      type="button"
                      key={o.slot}
                      className={`slot-box ${boxClass(o)}${selectedSlot === o.slot ? " selected" : ""}`}
                      style={{ left: `${(o.rect[0] / rec.width) * 100}%`, top: `${(o.rect[1] / rec.height) * 100}%`, width: `${(o.rect[2] / rec.width) * 100}%`, height: `${(o.rect[3] / rec.height) * 100}%` }}
                      onClick={() => setSelectedSlot(o.slot)}
                      title={`${o.slot}: ${stateLabel(o)}`}
                    >
                      {(o.state === "faceUp" || o.state === "unclear") && (
                        <span className={`slot-tag${o.card && RED.has(o.card[1] as string) ? " red" : ""}`}>
                          {o.card ? cardLabel(o.card) : "?"}
                          {o.confidence !== null && <small> {o.confidence.toFixed(2)}</small>}
                        </span>
                      )}
                    </button>
                  ))}
              {image &&
                showAmounts &&
                amountState &&
                amountState.fields
                  .filter((o) => showEmpty || o.state !== "empty")
                  .map((o) => {
                    const r = o.state === "read" && o.textBox ? o.textBox : o.rect;
                    return (
                      <button
                        type="button"
                        key={o.field}
                        className={`slot-box amount-box ${amountClass(o)}${selectedField === o.field ? " selected" : ""}`}
                        style={{ left: `${(r[0] / rec.width) * 100}%`, top: `${(r[1] / rec.height) * 100}%`, width: `${(r[2] / rec.width) * 100}%`, height: `${(r[3] / rec.height) * 100}%` }}
                        onClick={() => setSelectedField(o.field)}
                        title={`${o.field}: ${amountLabel(o)}${o.reason ? ` (${o.reason})` : ""}`}
                      >
                        <span className="slot-tag amount-tag">
                          {amountLabel(o)}
                          {o.confidence !== null && <small> {o.confidence.toFixed(2)}</small>}
                        </span>
                      </button>
                    );
                  })}
            </div>
          </section>

          <aside className="card review-side">
            <h3>Cards in this frame</h3>
            {!state && <p className="hint">{recognition ? "No recognition for this frame." : "Run card recognition first."}</p>}
            {state && (
              <table className="slots">
                <thead>
                  <tr>
                    <th>Region</th>
                    <th>Card</th>
                    <th>Conf.</th>
                    <th>State</th>
                  </tr>
                </thead>
                <tbody>
                  {state.slots
                    .filter((o) => o.state !== "empty")
                    .map((o) => (
                      <tr key={o.slot} className={`${boxClass(o)}${selectedSlot === o.slot ? " selected" : ""}`} onClick={() => setSelectedSlot(o.slot)}>
                        <td>{o.slot}</td>
                        <td className={o.card && RED.has(o.card[1] as string) ? "red" : ""}>{o.state === "faceDown" ? "▮" : cardLabel(o.card)}</td>
                        <td>{num(o.confidence, 2)}</td>
                        <td>{stateLabel(o)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
            {selected && (
              <div className="slot-detail">
                <h3>{selected.slot}</h3>
                <dl>
                  <dt>State</dt>
                  <dd>{stateLabel(selected)} ({selected.size} card size)</dd>
                  <dt>Answer</dt>
                  <dd>{selected.card ? cardLabel(selected.card) : "unknown"}</dd>
                  <dt>Best candidate</dt>
                  <dd>{selected.candidate ? cardLabel(selected.candidate) : "–"}</dd>
                  <dt>Rank</dt>
                  <dd>
                    score {num(selected.rankScore)} · margin {num(selected.rankMargin)}
                  </dd>
                  <dt>Suit</dt>
                  <dd>
                    score {num(selected.suitScore)} · margin {num(selected.suitMargin)}
                  </dd>
                  <dt>Confidence</dt>
                  <dd>{num(selected.confidence, 2)}</dd>
                  <dt>Region (px)</dt>
                  <dd>{selected.rect.join(", ")}</dd>
                  {selected.reason && (
                    <>
                      <dt>Why unknown</dt>
                      <dd>{selected.reason}</dd>
                    </>
                  )}
                </dl>
              </div>
            )}
            <h3>Amounts in this frame</h3>
            {!amountState && <p className="hint">{numbers ? "No amount recognition for this frame." : "Run recognition first."}</p>}
            {amountState && (
              <table className="slots">
                <thead>
                  <tr>
                    <th>Field</th>
                    <th>Amount</th>
                    <th>Conf.</th>
                    <th>State</th>
                  </tr>
                </thead>
                <tbody>
                  {amountState.fields
                    .filter((o) => showEmpty || o.state !== "empty")
                    .map((o) => (
                      <tr key={o.field} className={`${amountClass(o)}${selectedField === o.field ? " selected" : ""}`} onClick={() => setSelectedField(o.field)}>
                        <td>{o.field}</td>
                        <td>{amountLabel(o)}</td>
                        <td>{num(o.confidence, 2)}</td>
                        <td>{o.state === "unknown" ? `unknown: ${o.reason}` : o.state}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
            {selectedAmount && (
              <div className="slot-detail">
                <h3>{selectedAmount.field}</h3>
                <dl>
                  <dt>Answer</dt>
                  <dd>
                    {amountLabel(selectedAmount)}
                    {selectedAmount.amount && ` (${selectedAmount.amount.minorUnits} ${selectedAmount.amount.format === "cents" ? "cents" : "chips"}, exact integer)`}
                  </dd>
                  <dt>Characters seen</dt>
                  <dd>{selectedAmount.text ?? "–"}</dd>
                  {selectedAmount.reason && (
                    <>
                      <dt>Why unknown</dt>
                      <dd>{selectedAmount.reason}</dd>
                    </>
                  )}
                  <dt>Weakest glyph</dt>
                  <dd>
                    score {num(selectedAmount.minScore)} · margin {num(selectedAmount.minMargin)}
                  </dd>
                  <dt>Centring offset</dt>
                  <dd>{selectedAmount.centerOffset === null ? "–" : `${selectedAmount.centerOffset.toFixed(2)} pt`}</dd>
                  <dt>Confidence</dt>
                  <dd>{num(selectedAmount.confidence, 2)}</dd>
                  <dt>Glyphs</dt>
                  <dd className="glyphs">
                    {selectedAmount.glyphs.length === 0
                      ? "–"
                      : selectedAmount.glyphs.map((g, i) => (
                          <span key={i} title={`runner-up ${g.runnerUp ?? "–"}`}>
                            {g.label} {g.score.toFixed(2)}/{g.margin.toFixed(2)}
                          </span>
                        ))}
                  </dd>
                  <dt>Region (px)</dt>
                  <dd>{selectedAmount.rect.join(", ")}</dd>
                  <dt>Text box (px)</dt>
                  <dd>{selectedAmount.textBox?.join(", ") ?? "–"}</dd>
                  <dt>Line read in</dt>
                  <dd>{selectedAmount.lineMs.toFixed(2)} ms</dd>
                </dl>
              </div>
            )}
            {numbers && (
              <>
                <h3>Amount events</h3>
                <ul className="events">
                  {numbers.timeline.events.map((e, i) => (
                    <li key={i}>
                      <button type="button" className="link" onClick={() => (go(e.frame), setSelectedField(e.field))}>
                        {fmtTime(e.wallClockMs)} · {e.field} · {e.from} → {e.to}
                        {e.reason && ` (${e.reason})`}
                      </button>
                    </li>
                  ))}
                </ul>
                {numbers.timeline.flickers.length > 0 && (
                  <>
                    <h3>Amount flickers</h3>
                    <ul className="events">
                      {numbers.timeline.flickers.map((f, i) => (
                        <li key={i}>
                          <button type="button" className="link warn" onClick={() => go(f.frame)}>
                            {fmtTime(f.wallClockMs)} · {f.field}: {f.values.join(" → ")} in {f.durationMs} ms
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
            {recognition && (
              <>
                <h3>Card events</h3>
                <ul className="events">
                  {recognition.temporal.events.map((e, i) => (
                    <li key={i}>
                      <button type="button" className="link" onClick={() => go(e.frame)}>
                        {fmtTime(e.wallClockMs)} · {e.type}
                        {e.cards.length > 0 && ` · ${e.cards.map(cardLabel).join(" ")}`}
                      </button>
                    </li>
                  ))}
                </ul>
                <h3>Contradictions</h3>
                {recognition.temporal.contradictions.length === 0 ? (
                  <p className="hint">None reported.</p>
                ) : (
                  <ul className="events">
                    {recognition.temporal.contradictions.map((c, i) => (
                      <li key={i}>
                        <button type="button" className="link warn" onClick={() => go(c.frame)}>
                          {fmtTime(c.wallClockMs)} · {c.type}: {c.detail}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}
