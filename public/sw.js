// Deliberately minimal: this app is a live-trading dashboard, so the single most
// important rule here is that nothing trading-relevant is ever served stale. This
// service worker does two things -- transparently retry a page navigation that fails on
// a genuinely transient connection blip (see fetchNavigationWithRetry below), and if
// every retry is exhausted, show a static "connection lost" page instead of letting the
// browser's own generic network-error screen dead-end the user -- and nothing else. It
// was previously also a static-asset cache, which was retired because a persistent
// worker could combine assets from different Railway deployments and trigger a
// page-load failure of its own; that kind of caching is gone for good, not just
// disabled. The one thing cached here (offline.html) is categorically different: a
// single static file with zero trading data, never updated independently of a fresh
// deployment (see CACHE_NAME below), so it can never go stale in a way that matters --
// unlike the old asset cache, there's nothing here for two deployments' bytes to
// conflict over. It still has no fake "offline dashboard": if the network is down, this
// app is useless anyway (no live prices, no execution), so showing old data would be
// actively misleading -- offline.html shows nothing but that honest fact and a retry
// button, never cached trading state.
const CACHE_NAME = "forex-ai-offline-v1";
const OFFLINE_URL = "/offline.html";

// Real, confirmed gap (2026-09-19): the precache below used to be a single best-effort
// attempt with a silent catch -- if that ONE fetch failed for any transient reason
// during install (this file's own retry logic elsewhere documents that transient
// failures on this app are real and common, e.g. Railway edge-routing inconsistency),
// offline.html was never cached, and `install` never re-runs until the NEXT deploy
// ships a new service-worker version. Every navigation-retry exhaustion in between then
// fell all the way through to the browser's own raw "this page couldn't load" screen --
// exactly the operator-reported symptom -- instead of the intended graceful fallback.
// Retrying here (same backoff shape as NAVIGATE_RETRY_DELAYS_MS, deliberately not
// importing that array to keep this event handler fully self-contained and easy to
// reason about in isolation) makes a transient install-time failure self-heal instead
// of silently and permanently breaking the fallback for potentially weeks.
const PRECACHE_RETRY_DELAYS_MS = [500, 1500, 3000];

async function precacheOfflinePage() {
  const cache = await caches.open(CACHE_NAME);
  for (let attempt = 0; attempt <= PRECACHE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      await cache.add(OFFLINE_URL);
      return;
    } catch {
      if (attempt < PRECACHE_RETRY_DELAYS_MS.length) {
        await new Promise((resolve) => setTimeout(resolve, PRECACHE_RETRY_DELAYS_MS[attempt]));
      }
      // Every retry exhausted -- fetchNavigationWithRetry's own last-chance fetch (see
      // below) is the remaining safety net, not a second silent failure here.
    }
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheOfflinePage());
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// How many times to retry a failed page navigation, and how long to wait between
// attempts, before letting the real failure through. This exists to silently absorb a
// genuinely transient connection blip (confirmed real, not a guess -- the same URL was
// observed landing on a different physical Railway edge server, x-railway-edge: jnb1 vs
// lhr1, at different points in the same session, which can strand an in-flight
// navigation on a now-stale connection), not to paper over a real, sustained outage. The
// confirmed trigger is a mobile-data connection (no VPN involved), where a carrier-side
// tower handoff or re-routing event can take 1-3 seconds to settle. Widened on
// 2026-09-06 (500/1000/2000 -> +3000, ~3.5s -> ~6.5s total) after the shorter window
// still didn't cover every real drop -- server-side logs at the same time confirmed no
// crash/5xx, just the client (device) closing the connection, so this is the honest
// lever available: absorb a longer real blip before giving up, not a claim the
// underlying network issue is fixed. A genuine, sustained outage still fails after these
// -- see the fetch handler below for what happens then.
const NAVIGATE_RETRY_DELAYS_MS = [500, 1000, 2000, 3000];

async function fetchNavigationWithRetry(request) {
  let lastError;
  for (let attempt = 0; attempt <= NAVIGATE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      // A fresh clone each attempt -- a Request's body can only be read once, and a GET
      // navigation has none anyway, but this stays correct if that ever changes.
      return await fetch(request.clone());
    } catch (error) {
      lastError = error;
      if (attempt < NAVIGATE_RETRY_DELAYS_MS.length) {
        await new Promise((resolve) => setTimeout(resolve, NAVIGATE_RETRY_DELAYS_MS[attempt]));
      }
    }
  }
  // Every retry genuinely failed -- a sustained outage, not a blip. Serve the
  // precached, static, zero-trading-data offline page instead of leaving the browser to
  // show its own generic (and less actionable) network-error screen.
  const offline = await caches.match(OFFLINE_URL, { cacheName: CACHE_NAME });
  if (offline) return offline;
  // Self-healing last chance (2026-09-19): the precache retry above covers a transient
  // install-time failure, but if it's STILL missing here -- an old service-worker
  // version installed before that retry existed, or a genuinely unlucky repeat failure
  // -- try one direct, fresh fetch for offline.html before giving up. This is a brand
  // new connection, not a retry of the already-stranded navigation request above, so it
  // has a real chance of succeeding even when the retries just failed (this file's own
  // doc comment on NAVIGATE_RETRY_DELAYS_MS: the confirmed failure mode is often a
  // stale/stranded connection to a specific Railway edge node, not a true absence of
  // network -- a fresh request can land on a healthy edge node the stranded one
  // couldn't). Only falls through to the raw browser error if this also genuinely fails,
  // meaning the network is actually down, not just this one connection.
  try {
    const response = await fetch(OFFLINE_URL);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      void cache.put(OFFLINE_URL, response.clone());
      return response;
    }
  } catch {
    // Falls through to the throw below -- a genuine, real outage.
  }
  throw lastError;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.mode !== "navigate") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(fetchNavigationWithRetry(request));
});
