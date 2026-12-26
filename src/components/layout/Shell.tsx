"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { renew } from "@/lib/renew";

/**
 * The frame every page sits in: a button, and behind it the model in a drawer
 * on the right.
 *
 * The chat used to be the whole home page. It is a side panel now, which is
 * the right relationship: the site is the work, and the model is a way to
 * interrogate it. Opening the drawer never navigates, so you keep your place.
 *
 * Its code is not part of the first load. It comes when the page has been
 * there for a moment, or when somebody reaches for the button.
 */
type Drawer = typeof import("@/components/AskDrawer").default;
const load = () => import("@/components/AskDrawer").then((m) => m.default);

export default function Shell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [Drawer, setDrawer] = useState<Drawer | null>(null);

  const bring = useCallback(
    () =>
      load().then(
        // It has to be on the page, shut, before it can open.
        (D) => (flushSync(() => setDrawer(() => D)), true),
        () => false,
      ),
    [],
  );
  const close = useCallback(() => setOpen(false), []);
  /** When it was opened. While it grows Chrome takes a finger in it for one beside it, and that would close it again. */
  const since = useRef(0);
  const fab = useRef<HTMLButtonElement>(null);
  /** The chat grows out of the button: tell it where that is. */
  const show = useCallback(
    async (e: React.MouseEvent<HTMLElement>) => {
      const b = e.currentTarget.getBoundingClientRect();
      if (!(await bring())) return void renew();
      // As shares of its box: the page may get lower while it is open, and the circle still has to reach every corner.
      const w = document.querySelector<HTMLElement>(".drawer")?.offsetWidth || 1;
      const s = document.documentElement.style;
      s.setProperty("--ax", `${((100 * (b.left + Math.min(b.width / 2, 24) - window.innerWidth + w)) / w).toFixed(1)}%`);
      s.setProperty("--ay", `${((100 * (b.top + b.height / 2)) / window.innerHeight).toFixed(1)}%`);
      since.current = performance.now();
      setOpen(true);
    },
    [bring],
  );

  // Somebody has tapped the button before this was here to hear it: see layout.tsx.
  useEffect(() => {
    const root = document.documentElement;
    root.onclick = null;
    if (!("ask" in root.dataset)) return;
    delete root.dataset.ask;
    fab.current?.click();
  }, []);

  useEffect(() => {
    let id = 0;
    const soon = () => (id = window.setTimeout(bring, 2500));
    if (document.readyState === "complete") soon();
    else window.addEventListener("load", soon, { once: true });
    return () => {
      window.removeEventListener("load", soon);
      clearTimeout(id);
    };
  }, [bring]);

  useEffect(() => {
    document.documentElement.toggleAttribute("data-chat", open);
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    const button = fab.current;
    return () => {
      window.removeEventListener("keydown", onKey);
      // The focus goes back to where the chat was opened, unless something else has taken it.
      const had = document.activeElement;
      if (!had || had === document.body || had.closest(".drawer")) button?.focus({ preventScroll: true });
    };
  }, [open, close]);

  const near = () => void load().catch(() => {});
  return (
    <>
      <button ref={fab} type="button" inert={open} onClick={show} onPointerDown={near} onPointerEnter={near} onFocus={near} aria-expanded={open} className="ask-fab" data-hidden={open}>
        <span aria-hidden className="ask-fab-ring" />
        {/* The sphere that answers, small. */}
        <svg aria-hidden viewBox="0 0 16 16" className="ask-fab-star" fill="none" stroke="currentColor">
          <circle cx="8" cy="8" r="7.2" fill="#e8542b" stroke="none" />
          <path d="M3.4 4.6q4.6 2.2 9.2 0M1.2 7.6q6.8 3 13.6 0M1.8 11q6.2 2.7 12.4 0" stroke="#100e0d" strokeWidth="1.15" />
        </svg>
        <span>
          Ask<span className="ask-fab-rest"> my AI anything</span>
        </span>
      </button>

      {children}

      {Drawer && (
        <>
          <div className="drawer-scrim" data-open={open} onClick={() => performance.now() - since.current > 800 && close()} aria-hidden />
          <Drawer open={open} onClose={close} />
        </>
      )}
    </>
  );
}
