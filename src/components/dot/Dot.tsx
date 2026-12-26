"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Scene } from "./boot";
import { ground } from "./inks";
import { partsOf } from "./parts";
import type { Leg } from "./plan";
import { trackHeight } from "./track";
import { ELSEWHERE } from "@/content/elsewhere";
import type { Entry } from "@/content/resume";
import type { STORY } from "@/content/story";
import { SITE_CONFIG } from "@/lib/constants";
import { renew } from "@/lib/renew";
import "./dot.css";
import "./first-font.css";

const LINKS = ["Book a call", "X", "GitHub", "LinkedIn"].map((l) => ELSEWHERE.find((e) => e.label === l)!);
/** The long texts behind More are not part of the first load. They come a while after it, or when a finger goes down on one of the buttons. */
const tales = () => import("@/content/resume").then((m) => m.ENTRIES);
/** The scene starts by itself, and mostly before this: see boot.ts. */
const win = () => window as unknown as Scene;

/**
 * The home page. One canvas holds everything he has built, each thing inside
 * the dot of the one before; scrolling falls through them. In front of it are
 * plain words: a name and a sentence per stop, level, large and still.
 *
 * What the scene writes to (words, marks, canvas) may have changed before
 * React sees it for the first time. Those are told to put up with it.
 */
export default function Dot({ stops, story }: { stops: Leg[]; story: typeof STORY }) {
  const opener = useRef<HTMLElement | null>(null);
  /** What covers the page. Behind it there is nothing to draw. */
  const over = useRef({ chat: false, panel: false });
  /** A stop somebody asked for before there was a scene to go there. */
  const next = useRef<number | null>(null);
  const [panel, setPanel] = useState<"more" | null>(null);
  /** What the More panel tells. It keeps its text while it closes. */
  const [tale, setTale] = useState<Entry>();

  /** Tell the scene what it should know. */
  const sync = useCallback(() => {
    const { __dot } = win();
    if (!__dot) return;
    __dot.pause(over.current.chat || over.current.panel);
    if (next.current !== null) __dot.go(next.current);
    next.current = null;
  }, []);
  /** To a stop: straight into it, through the way out of the picture we are in. On the plain page: scroll. */
  const jump = useCallback(
    (i: number) => {
      if (opener.current?.closest(".dot-w")) opener.current = null; // handing the focus back to a stop would fly there instead
      setPanel(null);
      if (win().__dot === null || !("js" in document.documentElement.dataset)) return document.querySelectorAll(".dot-w")[i]?.scrollIntoView({ behavior: "smooth" });
      next.current = i;
      sync();
    },
    [sync],
  );

  useEffect(() => {
    const root = document.documentElement;
    // Coming from another page of the site, the scene's code may be here already. In development it always comes this way.
    if (process.env.NODE_ENV === "production") win().__dotBoot?.();
    else import("./boot").then(() => win().__dotBoot?.());
    // Links to a stop, from the chat for example, lead there. So does the address, when it is changed by hand.
    const named = (hash: string) => stops.findIndex((s) => s.id === hash.slice(1));
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest?.("a");
      if (!a || e.metaKey || e.ctrlKey || a.pathname !== location.pathname || a.origin !== location.origin || named(a.hash) < 0) return;
      e.preventDefault();
      jump(named(a.hash));
    };
    const onHash = () => named(location.hash) >= 0 && jump(named(location.hash));
    document.addEventListener("click", onClick);
    window.addEventListener("hashchange", onHash);
    // On a phone the chat covers everything: no need to draw behind it. On its side the same phone has room for both.
    const look = () => {
      over.current.chat = "chat" in root.dataset && innerWidth < 760;
      document.querySelector<HTMLElement>(".dot")!.inert = over.current.chat; // nor can anything behind it be reached
      sync();
    };
    const seen = new MutationObserver(look);
    seen.observe(root, { attributes: true, attributeFilter: ["data-chat"] });
    window.addEventListener("resize", look);
    window.addEventListener("dot", look);
    look();
    // By then everything else is here. From now on More opens at once, and also where there is no line.
    const later = setTimeout(() => tales().catch(() => {}), 5000);
    return () => {
      clearTimeout(later);
      seen.disconnect();
      window.removeEventListener("resize", look);
      window.removeEventListener("dot", look);
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick);
      win().__dot?.destroy();
      delete win().__dot;
      for (const k of ["live", "moved", "ground"]) delete root.dataset[k];
    };
  }, [stops, jump, sync]);

  const show = useCallback((p: "more", from: HTMLElement) => {
    opener.current = from;
    const r = from.getBoundingClientRect();
    document.documentElement.style.setProperty("--px", `${((100 * (r.left + r.width / 2)) / innerWidth).toFixed(1)}%`);
    document.documentElement.style.setProperty("--py", `${((100 * (r.top + r.height / 2)) / innerHeight).toFixed(1)}%`);
    setPanel(p);
  }, []);
  const hide = useCallback(() => setPanel(null), []);
  // While a panel is open the page behind it is inert and at rest; after, the focus goes back to what opened it.
  useEffect(() => {
    over.current.panel = !!panel;
    sync();
    if (!panel) {
      opener.current?.focus({ preventScroll: true });
      opener.current = null;
      return;
    }
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && hide();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel, hide, sync]);

  const parts = partsOf(story);
  return (
    <div className="dot" suppressHydrationWarning>
      <div className="dot-foot" aria-hidden />
      <div className="dot-box" tabIndex={-1}>
        <div className="dot-stage">
          {/* The greeting is written on it before any of this has loaded: see Pen.tsx. */}
          <canvas className="dot-canvas" aria-hidden suppressHydrationWarning />
          <main inert={!!panel}>
            {story.map((s, i) => {
              const hi = s.id === "intro";
              const H = hi ? "h1" : "h2";
              // Its words are always in view, so a browser that opens a link to them does not scroll anywhere: the scene is the one that goes there.
              const own = { id: s.id, className: "dot-w", "data-stop": s.id, "data-ground": ground(stops[i].bg), "data-on": "false", tabIndex: -1, suppressHydrationWarning: true };
              if (s.id === "contact")
                return (
                  <section key={s.id} {...own}>
                    <H className="dot-say" aria-label={s.title} data-top>
                      <span data-line>
                        Say h<span data-mark="i">ı</span>
                      </span>
                      <i data-mark="base" />
                    </H>
                    <div className="dot-t">
                      <a className="dot-mail" href={`mailto:${SITE_CONFIG.email}`}>
                        <span data-line data-mark="mail">
                          {SITE_CONFIG.email}
                        </span>
                      </a>
                      <p className="dot-links">
                        {LINKS.map((l) => (
                          <a key={l.label} href={l.href} target="_blank" rel="noreferrer">
                            <span data-line>{l.label}</span>
                          </a>
                        ))}
                      </p>
                    </div>
                  </section>
                );
              return (
                <section key={s.id} {...own}>
                  {hi && <H className="dot-sr">{s.title}</H>}
                  <div className="dot-t">
                    {!hi && (
                      <H className="dot-title" data-line style={{ "--long": Math.max(...s.title.split(" ").map((w) => w.length)) } as React.CSSProperties}>
                        {s.title}
                      </H>
                    )}
                    <p className={hi ? "dot-big" : undefined}>
                      <span data-line>{s.text}</span>
                      {s.entry && (
                        <>
                          {" "}
                          <button
                            type="button"
                            className="dot-more"
                            aria-haspopup="dialog"
                            aria-label={`More about ${s.title}`}
                            onPointerDown={() => void tales().catch(() => {})}
                            onClick={(e) => {
                              const from = e.currentTarget;
                              tales().then(
                                (all) => {
                                  setTale(all.find((x) => x.id === s.entry));
                                  show("more", from);
                                },
                                renew,
                              );
                            }}
                          >
                            <span data-line>More</span>
                          </button>
                        </>
                      )}
                    </p>
                    {s.small && (
                      <p className="dot-small" data-line>
                        {s.small}
                      </p>
                    )}
                  </div>
                </section>
              );
            })}
            {/* There as soon as the scene is: that answers it too. */}
            <button type="button" className="dot-cue">
              <span>Scroll down</span>
              <b>
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M12 3.5v17M4.5 13l7.5 7.5 7.5-7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </b>
            </button>
          </main>
          {/* The way around, and the scrollbar: one bar. See tabs.ts. */}
          <div className="dot-bar" role="toolbar" aria-label="Parts of the page" inert={!!panel} style={{ "--tabs": parts.length, "--letters": parts.reduce((n, p) => n + p.name.length, 0) } as React.CSSProperties}>
            {parts.map((p) => (
              <button key={p.name} type="button" data-tab aria-haspopup={p.stops.length > 1 ? "menu" : undefined} suppressHydrationWarning>
                <span>{p.name}</span>
                <i aria-hidden style={{ "--n": p.stops.length } as React.CSSProperties}>
                  {p.stops.map((s) => (
                    <b key={s} suppressHydrationWarning />
                  ))}
                </i>
              </button>
            ))}
          </div>
          {/* The names of the round windows that rise out of it. The windows themselves are drawn into the picture. */}
          <div className="dot-pop">
            {parts.map((p) => (
              <div key={p.name} role="menu" aria-orientation="horizontal" aria-label={p.name} suppressHydrationWarning>
                {p.stops.length > 1 &&
                  p.stops.map((s) => (
                    <button key={s} type="button" role="menuitem" tabIndex={-1} suppressHydrationWarning>
                      {story[s].short}
                    </button>
                  ))}
              </div>
            ))}
          </div>
        </div>
        <div className="dot-track" style={{ height: `${trackHeight(stops.length) * 100}lvh` }} />
      </div>

      <Panel open={panel === "more"} label={tale?.title ?? "More"} onClose={hide}>
        {tale && (
          <article className="dot-story">
            <h2>{tale.title}</h2>
            <p className="dot-when">{tale.org ? `${tale.org}. ${tale.when}.` : `${tale.when}.`}</p>
            <p className="dot-lead">{tale.claim}</p>
            {/* A sentence to a paragraph: easier on a phone than one block. */}
            {tale.line
              .replace(/([.!?]) (?=[A-Z])/g, "$1\n")
              .split("\n")
              .map((x) => (
                <p key={x}>{x}</p>
              ))}
            {tale.links && (
              <p className="dot-out">
                {tale.links.map((l) => (
                  <a key={l.href} href={l.href} target="_blank" rel="noreferrer">
                    {l.label}
                  </a>
                ))}
              </p>
            )}
          </article>
        )}
      </Panel>
    </div>
  );
}

/** A full screen that opens as a dot growing out of whatever was tapped. */
function Panel({ open, label, onClose, children }: { open: boolean; label: string; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const x = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current!.scrollTop = 0;
    x.current?.focus({ preventScroll: true });
  }, [open]);
  return (
    <div ref={box} tabIndex={-1} className="dot-panel" role="dialog" aria-modal="true" aria-label={label} data-open={open} inert={!open}>
      <div className="dot-in">
        <button ref={x} type="button" className="dot-x" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 14 14" aria-hidden>
            <path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        {children}
      </div>
    </div>
  );
}
