import { PAIRS, type Pair } from "./types";

/**
 * Short pauses on NEW trades after a surprise: a sudden price move or big breaking news
 * (see marketNews.ts). checkNews() reads this, so every engine and the manual-ideas alerts
 * obey one rule. It can only ever hold trades back -- nothing here opens or closes a trade.
 * Pauses live in memory on purpose: each lasts minutes, and a restart already sends engine
 * mode through its own guarded recovery. signalEngine.ts is also bundled for the browser,
 * so this file must stay free of database imports; marketNews.ts persists the on/off switch.
 */

export interface NewsPause {
  pairs: Pair[];
  reason: string;
  source: "price" | "headline";
  until: number;
}

const globalKey = Symbol.for("forex-ai.newsPause");
type State = { enabled: boolean; pauses: NewsPause[] };
type GlobalWithState = typeof globalThis & { [globalKey]?: State };
const g = globalThis as GlobalWithState;
const state: State = g[globalKey] ?? (g[globalKey] = { enabled: true, pauses: [] });

/** The markets a pair moves with. USOIL has no currency legs, so it answers to "OIL". */
export function assetsForPair(pair: Pair): string[] {
  return pair === "USOIL" ? ["OIL"] : pair.split("/");
}

export function pairsForAssets(assets: string[]): Pair[] {
  return PAIRS.filter((pair) => assetsForPair(pair).some((asset) => assets.includes(asset)));
}

export function isNewsGuardEnabled(): boolean {
  return state.enabled;
}

export function setNewsGuardEnabled(enabled: boolean): void {
  state.enabled = enabled;
}

export function addNewsPause(pause: NewsPause): void {
  state.pauses.push(pause);
}

/** Every pause still running, whether or not the switch is on (the switch only stops them blocking trades). */
export function activeNewsPauses(now: number): NewsPause[] {
  state.pauses = state.pauses.filter((p) => p.until > now);
  return [...state.pauses];
}

/** The pause holding back new trades on this pair, or null. */
export function newsPauseFor(pair: Pair, now: number): NewsPause | null {
  if (!state.enabled) return null;
  return activeNewsPauses(now).find((p) => p.pairs.includes(pair)) ?? null;
}

/** Test-only. */
export function resetNewsPauseForTests(): void {
  state.enabled = true;
  state.pauses = [];
}
