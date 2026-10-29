"use client";

import { useMemo, useSyncExternalStore } from "react";
import { usePolledResource } from "@/lib/hooks/usePolledResource";
import { formatPrice } from "@/lib/market/format";
import { beginnerNoTradeReason } from "@/lib/market/noTradeReason";
import { explainTrade, type ExplainCandle, type ExplainTrade, type TradeExplanation } from "@/lib/market/tradeExplainer";
import type { OpenPosition, Pair, PredictionUpdate, Timeframe } from "@/lib/market/types";
import { TIMEFRAME_MS } from "@/lib/market/timeframes";
import type { DurationStats } from "@/lib/market/tradeJournal";
import type { ManualPlan } from "./manualPlan";
import { MANUAL_PREFILL_EVENT, type ManualPrefillDetail } from "./ManualIdeasPanel";

export interface ExplainModes {
  explain: boolean;
  learning: boolean;
  yesterday: boolean;
}

const MODES_STORAGE_KEY = "explain-trade-modes";
const DEFAULT_MODES: ExplainModes = { explain: true, learning: false, yesterday: false };

// A tiny external store over localStorage, read through useSyncExternalStore: the server
// render (and hydration) use the defaults, then the saved choice applies -- no
// hydration mismatch, and no setState-in-effect. `current` also keeps working for the
// page view when storage is unavailable (private mode etc.).
let current: ExplainModes | null = null;
const listeners = new Set<() => void>();

function readModes(): ExplainModes {
  if (current) return current;
  try {
    const raw = window.localStorage.getItem(MODES_STORAGE_KEY);
    current = raw ? { ...DEFAULT_MODES, ...(JSON.parse(raw) as Partial<ExplainModes>) } : DEFAULT_MODES;
  } catch {
    current = DEFAULT_MODES;
  }
  return current;
}

function subscribeModes(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function updateModes(patch: Partial<ExplainModes>): void {
  current = { ...readModes(), ...patch };
  try {
    window.localStorage.setItem(MODES_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Storage unavailable -- `current` still carries the choice for this page view.
  }
  for (const listener of listeners) listener();
}

/** Explain/Learning/Yesterday switches, remembered per browser. Lives in Dashboard so the
 * chart (A/B labels, numbered candles) and this panel always agree. */
export function useExplainModes(): [ExplainModes, (patch: Partial<ExplainModes>) => void] {
  const modes = useSyncExternalStore(subscribeModes, readModes, () => DEFAULT_MODES);
  return [modes, updateModes];
}

interface CandlesResponse {
  candles: ExplainCandle[];
}
interface PositionsResponse {
  positions: OpenPosition[];
}

// The panel only reads CLOSED candles, so it doesn't need the chart's tick-by-tick feed.
const CANDLES_POLL_MS = 15_000;
const DAILY_POLL_MS = 5 * 60_000;
// Same shared key/interval as PriceChart/PositionsPanel -- usePolledResource dedupes.
const POSITIONS_POLL_MS = 1000;

const fetchJson = <T,>(url: string) => async (): Promise<T> => (await fetch(url)).json();

interface ExplainTradePanelProps {
  pair: Pair;
  timeframe: Timeframe;
  prediction: PredictionUpdate | null;
  /** Manual trade widget's in-progress plan -- explained when it's for this pair. */
  plan: ManualPlan | null;
  modes: ExplainModes;
  onModesChange: (patch: Partial<ExplainModes>) => void;
}

/**
 * "Explain Trade" -- a beginner-level, mentor-style read of the selected chart: the
 * trade's A (entry) / B (target) / SL, risk:reward and the engine's own confidence, then
 * trend, support/resistance, candles, structure, who's in control and a next-candle
 * lean, all from lib/market/tradeExplainer.ts. Purely explanatory: autopilot's decisions
 * are unchanged by anything here, and an open position on this pair always wins over a
 * fresh signal (same precedence as the chart). Below LOW_CONFIDENCE_THRESHOLD it says
 * so loudly instead of dressing the setup up.
 */
export function ExplainTradePanel({ pair, timeframe, prediction, plan, modes, onModesChange }: ExplainTradePanelProps) {
  const candleUrl = `/api/candles?pair=${encodeURIComponent(pair)}&timeframe=${encodeURIComponent(timeframe)}`;
  const dailyUrl = `/api/candles?pair=${encodeURIComponent(pair)}&timeframe=1d`;
  const { data: candleData } = usePolledResource<CandlesResponse>(`explain:${candleUrl}`, fetchJson<CandlesResponse>(candleUrl), CANDLES_POLL_MS);
  const { data: dailyData } = usePolledResource<CandlesResponse>(`explain:${dailyUrl}`, fetchJson<CandlesResponse>(dailyUrl), DAILY_POLL_MS);
  const { data: positionsData } = usePolledResource<PositionsResponse>("positions", fetchJson<PositionsResponse>("/api/positions"), POSITIONS_POLL_MS);
  const durationUrl = `/api/trade-journal/duration?pair=${encodeURIComponent(pair)}&timeframe=${encodeURIComponent(timeframe)}`;
  const { data: durationStats } = usePolledResource<DurationStats>(`explain:${durationUrl}`, fetchJson<DurationStats>(durationUrl), DAILY_POLL_MS);
  const tp = durationStats?.takeProfit;
  const pastTargetDuration =
    tp?.status === "calibrated" && tp.p25Ms !== null && tp.p75Ms !== null ? { loMs: tp.p25Ms, hiMs: tp.p75Ms, sampleSize: tp.sampleSize } : null;

  const matchingPrediction = prediction && prediction.pair === pair && prediction.timeframe === timeframe ? prediction : null;
  const position = positionsData?.positions.find((p) => p.pair === pair && p.takeProfit !== undefined);

  const trade: ExplainTrade | null = useMemo(() => {
    if (position && position.takeProfit !== undefined) {
      return {
        kind: "position",
        direction: position.direction,
        entry: position.openPrice,
        stopLoss: position.stopLoss ?? null,
        takeProfit: position.takeProfit,
        confidence: null,
        confluences: [],
      };
    }
    // The operator's own plan beats a passive signal: it's what they're about to place.
    if (plan && plan.pair === pair) {
      return { kind: "plan", direction: plan.direction, entry: plan.entry, stopLoss: plan.stopLoss, takeProfit: plan.takeProfit, confidence: plan.confidence, confluences: [] };
    }
    if (matchingPrediction?.evaluation.status === "signal") {
      const s = matchingPrediction.evaluation.signal;
      return { kind: "signal", direction: s.direction, entry: s.entry, stopLoss: s.stopLoss, takeProfit: s.takeProfit, confidence: s.confidence, confluences: s.confluences };
    }
    return null;
  }, [position, plan, pair, matchingPrediction]);

  const noTradeReason =
    matchingPrediction?.evaluation.status === "no_trade" ? beginnerNoTradeReason(matchingPrediction.evaluation.reason) : null;

  const explanation = useMemo(
    () =>
      candleData?.candles
        ? explainTrade({
            candles: candleData.candles,
            trade,
            trends: matchingPrediction?.trends ?? null,
            noTradeReason,
            dailyCandles: modes.yesterday ? (dailyData?.candles ?? null) : null,
            format: (p) => formatPrice(pair, p),
            barMs: TIMEFRAME_MS[timeframe],
            pastTargetDuration,
          })
        : null,
    // pastTargetDuration is rebuilt each render from durationStats, so key on that instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [candleData, trade, matchingPrediction, noTradeReason, dailyData, modes.yesterday, pair, timeframe, durationStats]
  );

  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-white/10 bg-zinc-900 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Explain trade · {pair} {timeframe}</h2>
        <div className="flex flex-wrap gap-1.5">
          <ModeToggle label="Explain" on={modes.explain} onClick={() => onModesChange({ explain: !modes.explain })} />
          <ModeToggle label="Learning" on={modes.learning} onClick={() => onModesChange({ learning: !modes.learning })} />
          <ModeToggle label="Yesterday" on={modes.yesterday} onClick={() => onModesChange({ yesterday: !modes.yesterday })} />
        </div>
      </div>

      {!explanation ? (
        <p className="text-sm text-zinc-500">Loading candles…</p>
      ) : (
        <>
          <TradeSummary explanation={explanation} noTradeReason={noTradeReason} />

          {modes.explain && explanation.nextMove && <NextMoveSection pair={pair} move={explanation.nextMove} />}

          {modes.explain && (
            <>
              {explanation.trade && trade && <TradeDiagram trade={trade} format={(p) => formatPrice(pair, p)} />}
              {(explanation.timing || explanation.afterTarget) && (
                <dl className="grid gap-2.5 text-sm sm:grid-cols-2">
                  {explanation.timing && <Section title="Path from A to B (estimate)" text={explanation.timing.text} />}
                  {explanation.afterTarget && <Section title="After B" text={explanation.afterTarget} />}
                </dl>
              )}
              <dl className="grid gap-2.5 text-sm sm:grid-cols-2">
                <Section title="Trend direction" text={explanation.trend} />
                <Section title="Support & resistance" text={explanation.supportResistance} />
                <Section title="Bullish or bearish candles" text={explanation.candles} />
                <Section title="Market structure" text={explanation.structure} />
                <Section title="Who's in control" text={explanation.control} />
                <Section
                  title="Next candle"
                  text={explanation.nextCandle.text}
                  tone={explanation.nextCandle.lean === "up" ? "text-emerald-300" : explanation.nextCandle.lean === "down" ? "text-rose-300" : undefined}
                />
              </dl>
              {explanation.setupReasons.length > 0 && (
                <div>
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">Why the engine took this setup</h3>
                  <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-300">
                    {explanation.setupReasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {modes.learning && explanation.lessons.length > 0 && (
            <div>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">
                Candle by candle (numbered on the chart{modes.explain ? "" : " when Explain is on"})
              </h3>
              <ol className="space-y-1.5 text-sm text-zinc-300">
                {explanation.lessons.map((l) => (
                  <li key={l.time} className="flex gap-2">
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-zinc-950 ${
                        l.color === "green" ? "bg-emerald-400" : l.color === "red" ? "bg-rose-400" : "bg-zinc-400"
                      }`}
                    >
                      {l.index}
                    </span>
                    <span className="min-w-0">{l.text}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {modes.yesterday && (
            <Section title="Yesterday analysis" text={explanation.yesterday ?? "Yesterday's daily candle isn't loaded yet."} />
          )}

          <p className="text-[11px] text-zinc-600">
            Explanations describe what the engine and the candles already show — they don&apos;t change what autopilot trades, and no
            setup is ever guaranteed to win.
          </p>
        </>
      )}
    </section>
  );
}

/** The candles' possible next move when there's no engine trade (tradeExplainer's
 * nextMove): text, an A/B/SL sketch, and a one-tap hand-off to the Manual trade widget
 * (which fills its own suggested SL/TP and still needs the operator's click to place). */
function NextMoveSection({ pair, move }: { pair: Pair; move: NonNullable<TradeExplanation["nextMove"]> }) {
  if (move.lean === "unclear") {
    return (
      <div className="rounded-lg border border-white/10 bg-zinc-950/50 p-3 text-sm">
        <p className="font-semibold text-zinc-200">Possible next move</p>
        <p className="mt-0.5 text-zinc-400">{move.text}</p>
      </div>
    );
  }
  const direction = move.lean === "up" ? "long" : "short";
  const sketch: ExplainTrade = { kind: "plan", direction, entry: move.entry, stopLoss: move.stop, takeProfit: move.target, confidence: null, confluences: [] };
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
      <p className="font-semibold text-amber-300">
        Possible next move: {move.lean === "up" ? "UP ▲" : "DOWN ▼"} <span className="font-normal text-zinc-400">(candle read, not a signal)</span>
      </p>
      <TradeDiagram trade={sketch} format={(p) => formatPrice(pair, p)} />
      <p className="text-zinc-300">{move.text}</p>
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent<ManualPrefillDetail>(MANUAL_PREFILL_EVENT, { detail: { pair, direction } }))}
        className="self-start rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
      >
        Try this in Manual trade ({move.lean === "up" ? "BUY" : "SELL"} {pair})
      </button>
    </div>
  );
}

function ModeToggle({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`rounded-md border px-2 py-1 text-xs font-medium ${
        on ? "border-sky-500/50 bg-sky-500/15 text-sky-300" : "border-white/10 bg-zinc-800 text-zinc-500 hover:text-zinc-300"
      }`}
    >
      {label} {on ? "ON" : "OFF"}
    </button>
  );
}

function Section({ title, text, tone }: { title: string; text: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{title}</dt>
      <dd className={`mt-0.5 ${tone ?? "text-zinc-300"}`}>{text}</dd>
    </div>
  );
}

function TradeSummary({ explanation, noTradeReason }: { explanation: TradeExplanation; noTradeReason: string | null }) {
  const t = explanation.trade;
  if (!t) {
    return (
      <div className="rounded-lg border border-white/10 bg-zinc-950/50 p-3 text-sm">
        <p className="font-semibold text-zinc-200">No trade right now</p>
        <p className="mt-0.5 text-zinc-400">{noTradeReason ?? "The engine hasn't found a setup on this pair/timeframe."}</p>
      </div>
    );
  }
  const isLong = t.direction === "long";
  return (
    <div className="flex flex-col gap-2">
      {t.lowConfidence && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm font-semibold text-amber-300">
          ⚠ LOW CONFIDENCE {t.confidence === null ? "(no engine setup agrees with this direction)" : `(${t.confidence}%)`} — NO TRADE RECOMMENDED
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
        <span className={`font-bold ${isLong ? "text-emerald-400" : "text-rose-400"}`}>
          {isLong ? "BUY" : "SELL"} {t.kind === "position" ? "(open position)" : t.kind === "plan" ? "(your manual plan — not placed yet)" : "(signal)"}
        </span>
        <Level label="A · Entry" value={t.a} />
        <Level label="B · Take profit" value={t.b} tone="text-emerald-300" />
        <Level label="SL · Stop loss" value={t.sl ?? "none set"} tone="text-rose-300" />
        <Level label="Risk/Reward" value={t.riskReward ?? "—"} />
        <Level
          label="Confidence"
          value={t.confidence !== null ? `${t.confidence}%` : t.kind === "plan" ? "no engine setup" : "not scored (already open)"}
        />
      </div>
    </div>
  );
}

function Level({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <span className="whitespace-nowrap">
      <span className="text-zinc-500">{label} </span>
      <span className={`font-semibold tabular-nums ${tone ?? "text-zinc-200"}`}>{value}</span>
    </span>
  );
}

/** A small, scale-correct sketch of A → B with SL: same idea as the chart's own path,
 * but isolated so a beginner can see the plan at a glance. */
function TradeDiagram({ trade, format }: { trade: ExplainTrade; format: (p: number) => string }) {
  const isLong = trade.direction === "long";
  const levels = [trade.entry, trade.takeProfit, ...(trade.stopLoss !== null ? [trade.stopLoss] : [])];
  const hi = Math.max(...levels);
  const lo = Math.min(...levels);
  const top = 14;
  const bottom = 106;
  const y = (p: number) => (hi === lo ? (top + bottom) / 2 : top + ((hi - p) / (hi - lo)) * (bottom - top));
  const color = isLong ? "#34d399" : "#f87171";
  const ax = 40;
  const bx = 220;
  const ay = y(trade.entry);
  const by = y(trade.takeProfit);
  return (
    <svg viewBox="0 0 320 120" className="h-auto w-full max-w-md" role="img" aria-label={`${isLong ? "Buy" : "Sell"} plan from A to B with stop loss`}>
      <defs>
        <marker id="explain-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill={color} />
        </marker>
      </defs>
      <line x1={20} x2={240} y1={ay} y2={ay} stroke="#71717a" strokeDasharray="4 3" />
      <line x1={20} x2={240} y1={by} y2={by} stroke="#34d399" strokeDasharray="4 3" opacity={0.6} />
      {trade.stopLoss !== null && <line x1={20} x2={240} y1={y(trade.stopLoss)} y2={y(trade.stopLoss)} stroke="#f87171" strokeDasharray="4 3" opacity={0.7} />}
      <path
        d={`M${ax},${ay} L${ax + 45},${ay + (by - ay) * 0.35} L${ax + 80},${ay + (by - ay) * 0.25} L${ax + 125},${ay + (by - ay) * 0.7} L${ax + 145},${ay + (by - ay) * 0.6} L${bx - 6},${by}`}
        fill="none"
        stroke={color}
        strokeWidth={2}
        markerEnd="url(#explain-arrow)"
      />
      <circle cx={ax} cy={ay} r={5} fill="#a1a1aa" />
      <circle cx={bx} cy={by} r={5} fill={color} />
      <text x={ax - 14} y={ay + 4} fill="#e4e4e7" fontSize="11" fontWeight="700">A</text>
      <text x={bx + 9} y={by + 4} fill={color} fontSize="11" fontWeight="700">B</text>
      <text x={246} y={ay + 4} fill="#a1a1aa" fontSize="10">Entry {format(trade.entry)}</text>
      <text x={246} y={by + 4} fill="#34d399" fontSize="10">TP {format(trade.takeProfit)}</text>
      {trade.stopLoss !== null && (
        <text x={246} y={y(trade.stopLoss) + 4} fill="#f87171" fontSize="10">SL {format(trade.stopLoss)}</text>
      )}
    </svg>
  );
}
