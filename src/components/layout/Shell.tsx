"use client";

import { useCallback, useEffect, useState } from "react";
import AskDrawer from "@/components/AskDrawer";

/**
 * The frame every page sits in: a button, and behind it the model in a drawer
 * on the right.
 *
 * The chat used to be the whole home page. It is a side panel now, which is
 * the right relationship: the site is the work, and the model is a way to
 * interrogate it. Opening the drawer never navigates, so you keep your place.
 */

export default function Shell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-expanded={open} className="ask-fab" data-hidden={open}>
        <span aria-hidden className="ask-fab-ring" />
        <svg aria-hidden viewBox="0 0 16 16" className="ask-fab-star" fill="currentColor">
          <path d="M8 0.5l1.6 4.6 4.6 1.6-4.6 1.6L8 12.9 6.4 8.3 1.8 6.7l4.6-1.6z" />
        </svg>
        <span>Ask my AI anything</span>
      </button>

      {children}

      <div className="drawer-scrim" data-open={open} onClick={close} aria-hidden />
      <AskDrawer open={open} onClose={close} />
    </>
  );
}
