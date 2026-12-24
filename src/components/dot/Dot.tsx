"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { mount, trackHeight, LEG, type Handle } from "./engine";
import { CREAM, INK } from "./engrave";
import type { Stop } from "./journey";
import type { RGB } from "./math";
import { ELSEWHERE, ENTRIES, type Entry } from "@/content/resume";
import type { Story } from "@/content/story";
import { SITE_CONFIG } from "@/lib/constants";
import "./dot.css";

const hex = (c: RGB) => "#" + c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
const ground = (c: RGB) => (c === INK ? "ink" : c === CREAM ? "cream" : "orange");
const LINKS = ["X", "GitHub", "LinkedIn"].map((l) => ELSEWHERE.find((e) => e.label === l)!);

/**
 * The home page. One canvas holds everything he has built, each thing inside
 * the dot of the one before; scrolling falls through them. In front of it are
 * plain words: a name and a sentence per stop, level, large and still.
 */
export default function Dot({ stops, story }: { stops: Stop[]; story: Story[] }) {
  const page = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const words = useRef<(HTMLElement | null)[]>([]);
  const rail = useRef<HTMLDivElement>(null);
  const segs = useRef<(HTMLElement | null)[]>([]);
  const trip = useRef<Handle | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [at, setAt] = useState(0);
  const [panel, setPanel] = useState<"map" | "more" | null>(null);
  /** What the More panel tells. It keeps its text while it closes. */
  const [tale, setTale] = useState<Entry>();
  const [moved, setMoved] = useState(false);

  /** To a stop: fly there, or on the plain page scroll. */
  const jump = useCallback((i: number) => {
    if (opener.current?.closest(".dot-w")) opener.current = null; // handing the focus back to a stop would fly there instead
    setPanel(null);
    if (trip.current) trip.current.go(i);
    else words.current[i]?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.js = ""; // on a very slow line the plain page has been up meanwhile (see layout.tsx)
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]') ?? document.head.appendChild(Object.assign(document.createElement("meta"), { name: "theme-color" }));
    // Without WebGL2, or if drawing ever fails, the same words are a plain page.
    const plain = (e: unknown) => {
      console.error(e);
      trip.current = null;
      page.current!.dataset.flat = "";
      delete root.dataset.sky;
      delete root.dataset.ground;
    };
    try {
      trip.current = mount({
        canvas: canvas.current!,
        track: track.current!,
        rail: rail.current!,
        words: words.current as HTMLElement[],
        route: stops,
        intro: !location.hash,
        hooks: {
          onStop: setAt,
          onMove(s) {
            // Past the last stop the way leads back to the first: the line runs empty again.
            const n = stops.length;
            const f = (i: number) => (i && s > n - 1 ? n - s : s - i + 1);
            segs.current.forEach((el, i) => el?.style.setProperty("--f", Math.min(1, Math.max(0, f(i))).toFixed(3)));
            if (s > 0.03 && trip.current?.ready) setMoved(true);
          },
          onGround(top, foot, side) {
            root.dataset.sky = ground(top);
            root.dataset.ground = ground(foot);
            side.forEach((c, i) => segs.current[i] && (segs.current[i]!.dataset.ground = ground(c)));
            meta.content = hex(top);
          },
          onFail: plain,
        },
      });
      (window as unknown as { __dot?: Handle }).__dot = trip.current;
    } catch (e) {
      plain(e);
    }
    // Links to a stop, from the chat for example, fly there.
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest?.("a");
      if (!a || e.metaKey || e.ctrlKey || a.pathname !== location.pathname || a.origin !== location.origin || !a.hash) return;
      const i = stops.findIndex((s) => s.id === a.hash.slice(1));
      if (i < 0) return;
      e.preventDefault();
      jump(i);
    };
    document.addEventListener("click", onClick);
    // On a phone the chat covers everything: no need to draw behind it.
    const chat = document.querySelector<HTMLElement>(".drawer");
    const seen = new MutationObserver(() => trip.current?.pause(chat?.dataset.open === "true" && innerWidth < 760));
    if (chat) seen.observe(chat, { attributes: true, attributeFilter: ["data-open"] });
    return () => {
      seen.disconnect();
      document.removeEventListener("click", onClick);
      trip.current?.destroy();
      trip.current = null;
      delete root.dataset.sky;
      delete root.dataset.ground;
    };
  }, [stops, jump]);

  const show = useCallback((p: "map" | "more", e: React.MouseEvent<HTMLElement>) => {
    opener.current = e.currentTarget;
    const r = e.currentTarget.getBoundingClientRect();
    document.documentElement.style.setProperty("--px", `${(r.left + r.width / 2).toFixed(0)}px`);
    document.documentElement.style.setProperty("--py", `${(r.top + r.height / 2).toFixed(0)}px`);
    setPanel(p);
  }, []);
  const hide = useCallback(() => setPanel(null), []);
  // While a panel is open the page behind it is inert and at rest; after, the focus goes back to what opened it.
  useEffect(() => {
    trip.current?.pause(!!panel);
    if (!panel) {
      opener.current?.focus({ preventScroll: true });
      opener.current = null;
      return;
    }
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && hide();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel, hide]);

  return (
    <div ref={page} className="dot">
      <canvas ref={canvas} className="dot-canvas" aria-hidden />
      <div className="dot-foot" aria-hidden />
      <div ref={track} className="dot-track" style={{ height: `${trackHeight(stops.length) * 100}lvh` }}>
        {stops.map((s, i) => (
          <span key={s.id} id={s.id} style={{ top: `${(i * LEG * 100).toFixed(2)}lvh` }} />
        ))}
      </div>

      <header className="dot-top" inert={!!panel}>
        <button type="button" className="dot-skip" aria-haspopup="dialog" aria-expanded={panel === "map"} onClick={(e) => show("map", e)}>
          Skip to
          <svg viewBox="0 0 10 6" aria-hidden fill="none" strokeLinecap="round" strokeLinejoin="round">
            <path d="M1 1l4 4 4-4" stroke="var(--dot-sky, transparent)" strokeWidth="5" />
            <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </button>
      </header>
      {/* How far down we are: one piece per stop, filled from the top. It stands where a scrollbar would, so nobody swipes sideways. */}
      <div ref={rail} className="dot-rail" inert={!!panel} onClick={(e) => (e.target as HTMLElement).closest(".dot-seg") || show("map", e)}>
        {story.map((s, i) => (
          <button
            key={s.id}
            type="button"
            className="dot-seg"
            tabIndex={-1}
            aria-hidden
            data-name={s.short}
            style={{ "--f": i ? 0 : 1 } as React.CSSProperties}
            ref={(el) => {
              segs.current[i] = el;
            }}
            onClick={() => jump(i)}
          >
            <i />
            <b />
          </button>
        ))}
      </div>

      <main inert={!!panel}>
        {story.map((s, i) => {
          const hi = s.id === "intro";
          const H = hi ? "h1" : "h2";
          const ref = (el: HTMLElement | null) => {
            words.current[i] = el;
          };
          const own = { ref, className: "dot-w", "data-stop": s.id, "data-ground": ground(stops[i].bg), "data-on": "false" };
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
                  <H className="dot-title" data-line>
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
                        onClick={(e) => {
                          setTale(ENTRIES.find((x) => x.id === s.entry));
                          show("more", e);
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
        <button type="button" className="dot-cue" data-on={!moved} onClick={() => jump(1)}>
          <span>Scroll down</span>
          <b>
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M12 3.5v17M4.5 13l7.5 7.5 7.5-7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </b>
        </button>
      </main>

      <Panel open={panel === "map"} label="Skip to" onClose={hide}>
        <ol className="dot-list">
          {story.map((s, i) => (
            <li key={s.id}>
              <button type="button" onClick={() => jump(i)} aria-current={i === at || undefined}>
                {s.short}
              </button>
            </li>
          ))}
        </ol>
      </Panel>

      <Panel open={panel === "more"} label={tale?.title ?? "More"} onClose={hide}>
        {tale && (
          <article className="dot-story">
            <h2>{tale.title}</h2>
            <p className="dot-when">{tale.org ? `${tale.org}. ${tale.when}.` : `${tale.when}.`}</p>
            <p>{tale.line}</p>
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
