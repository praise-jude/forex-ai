/**
 * Pure helpers for the headline reader in marketNews.ts: reading RSS, picking out the
 * headlines that could move the market, and checking what the AI said about them. Kept
 * free of network and AI imports so they can be tested directly.
 */

export type HeadlineImportance = "high" | "medium" | "low";

export interface FeedItem {
  title: string;
  link: string | null;
  publishedAt: number | null;
}

export interface HeadlineVerdict {
  id: string;
  importance: HeadlineImportance;
  assets: string[];
  summary: string;
}

export const NEWS_ASSETS = ["USD", "EUR", "GBP", "CAD", "XAU", "XAG", "OIL"] as const;

const MAX_SUMMARY_CHARS = 220;

// A cheap filter that decides what is worth spending the free AI quota on.
const MARKET_MOVING =
  /\b(tariffs?|trade (war|deal)|duties|interest rates?|rates? (cut|hike|decision|hold)|fomc|fed chair|emergency|intervention|sanctions?|invasion|invades?|missile|air ?strikes?|war|ceasefire|opec|oil (price|supply|output)|hormuz|default|debt ceiling|shutdown|bank (collapse|failure|run)|recession|inflation|cpi|payrolls?|jobs report|dollar|gold price|silver price|treasury yields?|executive order)\b/i;

export function isMarketMoving(title: string): boolean {
  return MARKET_MOVING.test(title);
}

function decodeEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function tag(block: string, name: string): string | null {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(block);
  return match ? decodeEntities(match[1]) : null;
}

/** Reads an RSS document. A malformed item is skipped, and anything unexpected returns []. */
export function parseFeedItems(xml: string): FeedItem[] {
  const items: FeedItem[] = [];
  for (const [block] of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const title = tag(block, "title");
    if (!title) continue;
    const published = Date.parse(tag(block, "pubDate") ?? "");
    items.push({ title, link: tag(block, "link"), publishedAt: Number.isNaN(published) ? null : published });
  }
  return items;
}

/** The same story arrives from many outlets; Google News also appends " - Publisher". */
export function headlineKey(title: string): string {
  return title
    .replace(/\s[-–|]\s[^-–|]{2,40}$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 70);
}

/**
 * Validates the AI's answer. Headlines are outside text and the model's reply is untrusted,
 * so only known headline ids and known assets survive, and anything else is dropped rather
 * than guessed at. A headline that isn't "high" can't pause anything.
 */
export function parseVerdicts(text: string, knownIds: Set<string>): HeadlineVerdict[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const verdicts: HeadlineVerdict[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "object" || entry === null) continue;
    const { id, importance, assets, summary } = entry as Record<string, unknown>;
    if (typeof id !== "string" || !knownIds.has(id)) continue;
    if (importance !== "high" && importance !== "medium" && importance !== "low") continue;
    if (typeof summary !== "string" || !summary.trim()) continue;
    const known = Array.isArray(assets) ? assets.filter((a): a is string => (NEWS_ASSETS as readonly unknown[]).includes(a)) : [];
    verdicts.push({ id, importance, assets: [...new Set(known)], summary: summary.trim().slice(0, MAX_SUMMARY_CHARS) });
  }
  return verdicts;
}
