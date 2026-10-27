"use client";

import { useEffect } from "react";

const CHECK_INTERVAL_MS = 60000;

/** The dashboard's panels already poll their own data, but the page's code only changes
 * on a full reload -- so after a deploy an open tab kept running the old version until
 * someone pressed refresh. This polls /api/version and reloads once it changes. It never
 * reloads under the operator's hands: it waits while the tab is hidden or while a form
 * field (e.g. the manual-trade ticket) has focus, and tries again on the next check or
 * when the tab comes back into view. A failed check (offline, logged out, mid-deploy)
 * is ignored rather than treated as a new version. */
export function AutoReloadOnDeploy() {
  useEffect(() => {
    let initialVersion: string | null = null;
    let pendingReload = false;

    const isBusy = () => {
      if (document.visibilityState !== "visible") return true;
      const active = document.activeElement;
      return !!active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT" || (active as HTMLElement).isContentEditable);
    };

    const check = async () => {
      if (!pendingReload) {
        try {
          const res = await fetch("/api/version", { cache: "no-store" });
          if (!res.ok) return;
          const { version } = (await res.json()) as { version?: string };
          if (!version) return;
          if (initialVersion === null) initialVersion = version;
          else if (version !== initialVersion) pendingReload = true;
        } catch {
          return;
        }
      }
      if (pendingReload && !isBusy()) window.location.reload();
    };

    void check();
    const interval = window.setInterval(() => void check(), CHECK_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return null;
}
