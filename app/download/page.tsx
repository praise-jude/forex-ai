import Link from "next/link";
import { latestAndroidRelease } from "@/lib/mobileRelease";

export const dynamic = "force-dynamic";

const FAILURE_TEXT = {
  not_configured: "The download isn't set up on the server yet (EXPO_TOKEN is missing).",
  no_build: "There's no downloadable Android build right now — a new one needs to be built.",
  lookup_failed: "Couldn't reach Expo to find the latest build. Try again in a minute.",
} as const;

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export default async function DownloadPage() {
  const result = await latestAndroidRelease();

  return (
    <main className="flex min-h-dvh items-center justify-center bg-zinc-950 p-4 text-zinc-100">
      <div className="flex w-full max-w-sm flex-col gap-4 rounded-xl border border-white/10 bg-zinc-900 p-5">
        <h1 className="text-lg font-semibold">Forex AI for Android</h1>

        {result.ok ? (
          <>
            <a
              href="/forex-ai.apk"
              className="rounded-lg bg-emerald-500 px-4 py-3 text-center text-base font-semibold text-zinc-950 hover:bg-emerald-400"
            >
              Download latest app
            </a>
            <p className="text-xs text-zinc-500">
              Version {result.release.appVersion} (build {result.release.versionCode})
              {result.release.completedAt ? ` · ${formatDate(result.release.completedAt)}` : ""}
            </p>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-zinc-300">
              <li>Tap the downloaded file.</li>
              <li>
                If Android asks, tap <span className="font-medium">Settings</span> → allow this source, then go back.
              </li>
              <li>
                Tap <span className="font-medium">Install</span> (or <span className="font-medium">Update</span>). No need to
                uninstall first — you stay logged in.
              </li>
            </ol>
          </>
        ) : (
          <p className="text-sm text-amber-400">{FAILURE_TEXT[result.reason]}</p>
        )}

        <Link href="/dashboard" className="text-center text-sm text-zinc-400 hover:text-zinc-200">
          Back to dashboard
        </Link>
      </div>
    </main>
  );
}
