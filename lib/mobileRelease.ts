// Finds the newest installable Android APK for forex-ai-mobile on EAS, so /download and
// /forex-ai.apk always hand out the latest build instead of a file committed into
// public/ (which went stale, and its ~54MB made `railway up` time out). The Expo
// project is private, so this needs EXPO_TOKEN (an expo.dev access token) on the
// server; without it every caller gets a clear "not configured" result, never a guess.

const EXPO_GRAPHQL_URL = "https://api.expo.dev/graphql";
// forex-ai-mobile's app.json extra.eas.projectId / updates.url.
const EXPO_PROJECT_ID = "ab59e0fc-255a-413a-9bdb-4a84898783fd";
const APK_BUILD_PROFILE = "production-apk";
const CACHE_MS = 5 * 60_000;

export interface AndroidRelease {
  versionCode: number;
  appVersion: string;
  completedAt: string;
  /** expo.dev/artifacts/... -- a stable link that redirects to a fresh signed download. */
  url: string;
}

export type AndroidReleaseResult =
  | { ok: true; release: AndroidRelease }
  | { ok: false; reason: "not_configured" | "no_build" | "lookup_failed" };

interface BuildNode {
  appVersion: string | null;
  appBuildVersion: string | null;
  completedAt: string | null;
  expirationDate: string | null;
  artifacts: { applicationArchiveUrl: string | null } | null;
}

const QUERY = `query LatestApk($appId: String!) {
  app { byId(appId: $appId) {
    builds(offset: 0, limit: 10, filter: { platform: ANDROID, status: FINISHED, buildProfile: "${APK_BUILD_PROFILE}" }) {
      appVersion appBuildVersion completedAt expirationDate artifacts { applicationArchiveUrl }
    }
  } }
}`;

let cached: { at: number; result: AndroidReleaseResult } | null = null;

export async function latestAndroidRelease(): Promise<AndroidReleaseResult> {
  const token = process.env.EXPO_TOKEN;
  if (!token) return { ok: false, reason: "not_configured" };
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.result;

  let result: AndroidReleaseResult;
  try {
    const res = await fetch(EXPO_GRAPHQL_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ query: QUERY, variables: { appId: EXPO_PROJECT_ID } }),
      cache: "no-store",
    });
    const body = (await res.json()) as { data?: { app?: { byId?: { builds?: BuildNode[] } } }; errors?: unknown };
    const builds = body.data?.app?.byId?.builds;
    if (!res.ok || !builds) {
      console.error("[mobileRelease] EAS build lookup failed:", res.status, JSON.stringify(body.errors ?? body).slice(0, 500));
      // Don't cache a failure for the full window -- retry on the next request.
      return { ok: false, reason: "lookup_failed" };
    }
    // EAS deletes artifacts after a retention period (an 11 Oct link was already 404 by
    // 27 Oct), so skip any build whose download is gone rather than linking a dead file.
    const now = Date.now();
    const live = builds.find(
      (b) => b.artifacts?.applicationArchiveUrl && (!b.expirationDate || Date.parse(b.expirationDate) > now)
    );
    result = live
      ? {
          ok: true,
          release: {
            versionCode: Number(live.appBuildVersion ?? 0),
            appVersion: live.appVersion ?? "",
            completedAt: live.completedAt ?? "",
            url: live.artifacts!.applicationArchiveUrl!,
          },
        }
      : { ok: false, reason: "no_build" };
  } catch (error) {
    console.error("[mobileRelease] EAS build lookup failed:", error);
    return { ok: false, reason: "lookup_failed" };
  }
  cached = { at: Date.now(), result };
  return result;
}
