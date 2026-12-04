/**
 * The monthly service fee on live copy (operator decision 2026-12-04: members pay 20% of the profit, every month).
 * Pure: no database, no network, so the arithmetic is tested. Two rules protect the member:
 *  - the fee is on NET profit of copied trades for the month (profit plus commission and swap), never on a loss;
 *  - a losing month is carried forward, so a later profit first has to win it back (a "high-water mark"): the
 *    member never pays 20% on gains that only repaired an earlier loss.
 * The fee is computed from the member's own broker history, shown to the owner as a statement, and only collected
 * when the owner chooses to. Nothing here charges anyone.
 */

export const DEFAULT_FEE_RATE_PCT = 20;

export interface Deal {
  id?: string;
  positionId?: string;
  type?: string; // DEAL_TYPE_BUY / DEAL_TYPE_SELL / DEAL_TYPE_BALANCE ...
  entryType?: string; // DEAL_ENTRY_IN / DEAL_ENTRY_OUT
  comment?: string;
  profit?: number;
  commission?: number;
  swap?: number;
  /** ISO time string as MetaApi sends it. */
  time?: string;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Position ids opened by the copier: the entry deal carries the "FXAI" comment the copier sets on every order. */
export function copiedPositionIds(deals: Deal[]): Set<string> {
  const ids = new Set<string>();
  for (const d of deals) {
    if (d.positionId && d.entryType === "DEAL_ENTRY_IN" && typeof d.comment === "string" && d.comment.startsWith("FXAI")) ids.add(d.positionId);
  }
  return ids;
}

/**
 * Net result of copied trades CLOSED in the deals given (profit + commission + swap of every deal of a copied
 * position, counted only for positions that have an exit deal in the window). Deposits, withdrawals and the
 * member's own manual trades are never counted. Entry commissions are included because they belong to the trade.
 */
export function netCopiedProfit(deals: Deal[], entryDeals: Deal[] = deals): { net: number; trades: number } {
  const copied = copiedPositionIds([...entryDeals, ...deals]);
  const closed = new Set(deals.filter((d) => d.entryType === "DEAL_ENTRY_OUT" && d.positionId && copied.has(d.positionId)).map((d) => d.positionId as string));
  let net = 0;
  for (const d of [...new Map([...entryDeals, ...deals].map((x) => [x.id ?? `${x.positionId}|${x.entryType}|${x.time}`, x])).values()]) {
    if (d.positionId && closed.has(d.positionId)) net += num(d.profit) + num(d.commission) + num(d.swap);
  }
  return { net: Number(net.toFixed(2)), trades: closed.size };
}

export interface FeeResult {
  /** Net profit of copied trades this month (negative for a losing month). */
  netProfit: number;
  /** Loss still to be won back before a fee is due, brought into this month. */
  carriedLossIn: number;
  /** The part of this month's profit that the fee is charged on. */
  chargeable: number;
  fee: number;
  /** Loss to carry into next month. */
  carriedLossOut: number;
}

/** Pure. `carriedLoss` is zero or positive (money still owed back to the high-water mark). */
export function computeFee(netProfit: number, carriedLoss: number, ratePct: number = DEFAULT_FEE_RATE_PCT): FeeResult {
  const loss = Math.max(0, carriedLoss);
  const afterCarry = netProfit - loss;
  if (afterCarry <= 0) {
    return { netProfit, carriedLossIn: loss, chargeable: 0, fee: 0, carriedLossOut: Number((-afterCarry).toFixed(2)) };
  }
  return { netProfit, carriedLossIn: loss, chargeable: Number(afterCarry.toFixed(2)), fee: Number(((afterCarry * ratePct) / 100).toFixed(2)), carriedLossOut: 0 };
}

export interface Statement {
  /** "2026-12" */
  month: string;
  trades: number;
  netProfit: number;
  carriedLossIn: number;
  chargeable: number;
  fee: number;
  carriedLossOut: number;
  ratePct: number;
  currency: string;
  createdAt: number;
  paid: boolean;
  paidAt: number | null;
}

export interface FeeLedger {
  statements: Statement[];
}

export const EMPTY_LEDGER: FeeLedger = { statements: [] };

/** Loss carried into `month`: the closing carry of the latest earlier statement, else zero. */
export function carriedLossInto(ledger: FeeLedger, month: string): number {
  const earlier = ledger.statements.filter((s) => s.month < month).sort((a, b) => a.month.localeCompare(b.month));
  return earlier.length ? earlier[earlier.length - 1].carriedLossOut : 0;
}

export function parseLedger(raw: string | null | undefined): FeeLedger {
  if (!raw) return { statements: [] };
  try {
    const v = JSON.parse(raw) as FeeLedger;
    return v && Array.isArray(v.statements) ? v : { statements: [] };
  } catch {
    return { statements: [] };
  }
}

/** Start (inclusive) and end (exclusive) of a UTC month, as ms. Null for a malformed "YYYY-MM". */
export function monthRange(month: string): { fromMs: number; toMs: number } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  return { fromMs: Date.UTC(y, mo, 1), toMs: Date.UTC(y, mo + 1, 1) };
}
