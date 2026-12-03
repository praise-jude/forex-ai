import { getCustomerUserId } from "@/lib/account/customerAuth";
import { customerSignalList } from "@/lib/account/customerView";
import { findUserById } from "@/lib/account/users";
import { customerAccess } from "@/lib/account/billing";
import { getMarketNewsSnapshot } from "@/lib/market/marketNews";
import { priceStore } from "@/lib/market/priceStore";
import { signalStore } from "@/lib/market/signalStore";
import { isFromDisabledEngine } from "@/lib/market/signalVisibility";
import { PAIRS } from "@/lib/market/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The customer's read-only view: recent trade ideas, live prices and market news. Needs a customer
 * session (cookie or Bearer token) and never returns the operator's positions, trades, balances or any
 * account detail -- see customerView.ts for the allow-listed shape.
 */
export async function GET(request: Request) {
  const userId = await getCustomerUserId(request);
  const user = userId ? await findUserById(userId) : undefined;
  if (!user) {
    return Response.json({ error: "unauthorized", message: "Sign in to see signals." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  // Trade ideas are the paid product. With billing off everyone sees them; VIP is always free.
  const access = await customerAccess(user.id);
  if (access.blocked) {
    return Response.json(
      {
        error: "payment_required",
        message: access.status === "past_due" ? "Your paid time has run out. Renew to see trade ideas again." : "Subscribe to see trade ideas.",
      },
      { status: 402, headers: { "Cache-Control": "no-store" } }
    );
  }

  const now = Date.now();
  const news = getMarketNewsSnapshot(now);
  return Response.json(
    {
      asOf: now,
      signals: customerSignalList(signalStore.all().filter((s) => !isFromDisabledEngine(s)), now),
      watchlist: PAIRS.map((pair) => {
        const price = priceStore.get(pair);
        return { pair, bid: price?.bid ?? null, ask: price?.ask ?? null };
      }),
      news: {
        headlines: news.headlines.slice(0, 10).map((h) => ({ title: h.title, source: h.source, link: h.link, at: h.at })),
        upcoming: news.upcoming,
      },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
