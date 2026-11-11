"use client";

import { useEffect, useState } from "react";
import { OPERATOR_GUIDE } from "@/lib/market/operatorGuide";

/** "How to use" -- the operator's plain-words manual for running the autopilot
 * (lib/market/operatorGuide.ts). Read-only; changes nothing. */
export function HowToUseButton() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-sm font-medium text-sky-300 hover:bg-sky-500/20"
      >
        How to use
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-3 sm:p-6" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-label="How to use the autopilot"
            className="flex w-full max-w-xl flex-col gap-4 rounded-xl border border-white/10 bg-zinc-900 p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-zinc-100">How to use the autopilot</h2>
              <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-white/10 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-700">
                Close
              </button>
            </div>
            {OPERATOR_GUIDE.map((section) => (
              <div key={section.title}>
                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-sky-300">{section.title}</h3>
                <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-zinc-300">
                  {section.lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
