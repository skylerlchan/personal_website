import { mount, type Handle } from "./engine";
import { PLACE, type Opening } from "./greeting";
import { ground, hex } from "./inks";
import { partsOf } from "./parts";
import { WIDE } from "./track";
import { ROUTE } from "./worlds";
import { STORY } from "@/content/story";

/**
 * Starts the scene on the page as the server wrote it. This file and all it
 * needs are a bundle of their own (scripts/dot.mjs), the first thing the page
 * asks for: so the scene does not wait for React. That comes after it, for
 * the panels and the chat, and finds the scene on window.__dot.
 */
export type Scene = {
  /** null: it cannot be drawn here, and the page is a plain one. */
  __dot?: Handle | null;
  __dotBoot?(): void;
  __open?: Opening;
};
const win = window as unknown as Scene;
/** Under this name the page remembers which version of this file it has given up on. */
const GONE = "dot-gone";
/** No room for picture, words and bar on one screen: a page enlarged to 300 percent, or a window a few lines high. */
const tight = (room = 340) => document.documentElement.clientHeight < room && !matchMedia(WIDE).matches;
const CRAMPED = "no room for the scene";
/** The page it runs on, and the stop whose words were up last. */
let on: HTMLElement | null = null;
let place = ROUTE[0].id;
/** Why the page is a plain one. */
let why: unknown;

win.__dotBoot = () => {
  const page = document.querySelector<HTMLElement>(".dot");
  if (!page || (page === on && win.__dot !== undefined)) return;
  // An app that shows the page may not have given it a size yet, and need not tell when it has.
  if (!document.documentElement.clientHeight) return void setTimeout(win.__dotBoot!, 100);
  // Still running, but on another page than this: React has written it anew.
  const torn = win.__dot;
  torn?.destroy();
  on = page;
  const $ = <T extends HTMLElement>(s: string) => page.querySelector<T>(s)!;
  const root = document.documentElement;
  // On a very slow line the plain page has been up meanwhile (see layout.tsx), and somebody may be reading on in it.
  const read = "js" in root.dataset || !scrollY ? undefined : [...page.querySelectorAll<HTMLElement>(".dot-w")].findLast((w) => w.getBoundingClientRect().top < innerHeight / 2)?.id;
  root.dataset.js = "";
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]') ?? document.head.appendChild(Object.assign(document.createElement("meta"), { name: "theme-color" }));
  // Without WebGL2, or if drawing ever fails, the same words are a plain page.
  const plain = (e: unknown) => {
    if ((why = e) !== CRAMPED) console.error(e);
    // Who loads a plain page anew is brought back by the browser to where they were reading in it.
    const back = !win.__dot && !!location.hash && (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type !== "navigate";
    win.__dot = null;
    page.dataset.flat = "";
    delete root.dataset.ground;
    // The browser may have looked for it before there was anything to scroll. The first one is at the top anyway.
    if (place !== ROUTE[0].id && !back) document.getElementById(place)?.scrollIntoView();
  };
  // There is no opening when we come from another page of the site.
  const open = win.__open;
  delete win.__open;
  const at = torn ? place : (read ?? open?.at ?? location.hash.slice(1));
  const start = Math.max(0, ROUTE.findIndex((s) => s.id === at));
  place = ROUTE[start].id;
  let soon = 0;
  addEventListener("resize", () => {
    clearTimeout(soon);
    // A keyboard under the chat is no reason, and once that is closed it takes a moment to go.
    soon = window.setTimeout(() => {
      if (page !== on || "chat" in root.dataset) return;
      if (win.__dot && tight()) {
        win.__dot.destroy();
        plain(CRAMPED);
      } else if (why === CRAMPED && !tight(440)) location.reload();
    }, 500);
  });
  try {
    if (tight()) throw CRAMPED;
    win.__dot = mount({
      canvas: $<HTMLCanvasElement>(".dot-canvas"),
      box: $(".dot-box"),
      track: $(".dot-track"),
      bar: $(".dot-bar"),
      pop: $(".dot-pop"),
      words: [...page.querySelectorAll<HTMLElement>(".dot-w")],
      start,
      parts: partsOf(STORY),
      route: ROUTE,
      pen: open,
      hooks: {
        onReady() {
          root.dataset.live = "";
        },
        onStop(i) {
          place = ROUTE[i].id;
          // The address named the stop we came for. We have left it.
          if (location.hash && location.hash.slice(1) !== place) history.replaceState(history.state, "", location.pathname + location.search);
        },
        onMove(s) {
          if (s > 0.03) root.dataset.moved = "";
        },
        onGround(top, foot) {
          root.dataset.ground = ground(foot);
          meta.content = hex(top);
        },
        onLost() {
          // Is this very file gone as well? Then a new version has come online since the page was opened: on with that one, at the same stop.
          const me = import.meta.url;
          fetch(me, { method: "HEAD", cache: "no-store" })
            .then((r) => {
              if (r.status !== 404 || sessionStorage.getItem(GONE) === me) return;
              sessionStorage.setItem(GONE, me); // if that brings back the same, not again
              location.reload();
            })
            .catch(() => {});
        },
        onFail: plain,
      },
    });
    $(".dot-cue").onclick = (e) => win.__dot?.go(1, !e.detail);
    dispatchEvent(new Event("dot")); // for Dot.tsx, if that was here first
  } catch (e) {
    plain(e);
  }
};

addEventListener("pagehide", () => {
  try {
    if (win.__dot || why === CRAMPED) sessionStorage.setItem(PLACE, place);
  } catch {}
});

// The page may still be coming in, or not be painted yet. What there is to read goes first.
const boot = () => win.__dotBoot!();
if (!win.__open && document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
else if (performance.getEntriesByType("paint").length) boot();
else requestAnimationFrame(() => setTimeout(boot));
