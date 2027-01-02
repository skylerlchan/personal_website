import type { Metadata } from "next";
import { Geist } from "next/font/google";
import Shell from "@/components/layout/Shell";
import { PLACE } from "@/components/dot/greeting";
import { ground } from "@/components/dot/inks";
import { PLAN } from "@/components/dot/plan";
import { POSTHOG, SITE_CONFIG } from "@/lib/constants";
import { seen } from "@/lib/seen";
import "./globals.css";

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
  display: "swap",
  // Asked for ahead of time it would hold back the first paint. The words of the first screen bring their own letters: first-font.css.
  preload: false,
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_CONFIG.url),
  title: SITE_CONFIG.name,
  description: SITE_CONFIG.description,
  authors: [{ name: SITE_CONFIG.name }],
  creator: SITE_CONFIG.name,
  openGraph: {
    title: SITE_CONFIG.name,
    description: SITE_CONFIG.description,
    url: SITE_CONFIG.url,
    siteName: SITE_CONFIG.name,
    images: [{ url: "/images/og-image.jpg", width: 1200, height: 630 }],
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_CONFIG.name,
    description: SITE_CONFIG.description,
    images: ["/images/og-image.jpg"],
    creator: "@SkylerChan17",
  },
  robots: { index: true, follow: true },
};

const personSchema = {
  "@context": "https://schema.org",
  "@type": "Person",
  name: SITE_CONFIG.name,
  url: SITE_CONFIG.url,
  email: SITE_CONFIG.email,
  description: SITE_CONFIG.description,
  sameAs: [
    "https://github.com/skylerlchan",
    "https://www.linkedin.com/in/skylerchan",
    "https://x.com/SkylerChan17",
  ],
};

/** What cannot wait for React. It goes into the page as text and runs before the first paint, so it must not use anything else from this file. `place`: where the front page remembers the stop it was left at. `grounds`: that of every stop, the one it opens at otherwise first. */
function early(live: boolean, place: string, grounds: Record<string, string>) {
  const root = document.documentElement;
  // A script is coming, so the plain page stays hidden. If there is no scene after a while, it is shown after all.
  root.dataset.js = "";
  const plain = () => delete root.dataset.js;
  setTimeout(() => "__dot" in window || plain(), 9000);
  // The stop the front page opens at: the one in the address, after a reload the one it was left at, or the first. The words of that one are there with the first paint, before any script of the scene: see dot.css.
  if (location.pathname === "/") {
    // A link to a piece of text (#:~:text=), as search engines make them: the browser moves the page until that is in the middle. Ours stands still on the screen while the page moves, so Safari goes on for ever. A new address makes it forget the text.
    const { href } = location;
    history.replaceState(history.state, "", "#-");
    history.replaceState(history.state, "", href);
    // Chrome does not forget it, but says that there was one. Until somebody takes hold of the page the scene stays where it is: see engine.ts.
    if (/:~:/.test(performance.getEntriesByType("navigation")[0]?.name)) {
      root.dataset.text = "";
      for (const e of ["pointerdown", "touchstart", "wheel", "keydown"]) addEventListener(e, () => delete root.dataset.text, { once: true, passive: true, capture: true });
    }
    let at = location.hash.slice(1);
    if (!at && (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type !== "navigate")
      try {
        at = sessionStorage.getItem(place) ?? "";
      } catch {} // a browser that keeps nothing: from the top
    root.dataset.opens = at ||= Object.keys(grounds)[0];
    if (at in grounds) root.dataset.ground = grounds[at];
  }
  // React's files, if scripts/line.mjs has taken them out of the page. They are asked for once the first file of the scene is here: the others are on their way then, and these come behind them. They do not wait if it fails, if it takes too long, or if somebody taps Ask.
  const late: string[] = [];
  let due = false;
  const bring = () => {
    due = true;
    const files = late.splice(0).map((src) => Object.assign(document.createElement("script"), { src, async: false }));
    // They load side by side and run in this order, the one that starts React last. With one missing React would throw the page away and show an error in its place, so then it must not start: in another document a script does not run.
    for (const s of files) s.onerror = () => document.implementation.createHTMLDocument().adoptNode(files[files.length - 1]);
    document.head.append(...files);
  };
  (window as unknown as { __late(files: string[]): void }).__late = (files) => {
    late.push(...files);
    if (due || "__dotBoot" in window) bring(); // it may have come before this was here to hear it
  };
  for (const e of ["load", "error"]) document.addEventListener(e, ({ target }) => /\/dot\//.test((target as HTMLScriptElement).src) && bring(), true);
  if (performance.getEntriesByType("resource").some((r) => /\/dot\//.test(r.name))) bring(); // on a second visit it can be here before this script
  setTimeout(bring, 3000);
  // A tap on Ask, before React is there to hear it: see Shell.tsx.
  root.onclick = (e) => {
    if (!(e.target as Element).closest(".ask-fab")) return;
    root.dataset.ask = "";
    bring();
  };
  if (!live) return;
  // A script has not come: the line was gone for a moment, and nothing asks twice. Once there is a line the page is loaded anew. If that does not help either, it is a plain one.
  const again = () =>
    fetch(location.pathname, { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(4000) }).then(
      (r) => r.ok && location.reload(),
      () => setTimeout(again, 1500),
    );
  let once = false;
  const lost = (e: Event) => {
    if (once || !/\/(dot|_next)\//.test((e.target as HTMLScriptElement).src)) return;
    once = true;
    let anew = performance.getEntriesByType("navigation").some((n) => (n as PerformanceNavigationTiming).type === "reload");
    // Some browsers do not say how the page was opened. A mark, or this would go on for ever.
    try {
      const at = Date.now();
      anew ||= at - Number(sessionStorage.getItem("anew")) < 60000;
      if (!anew) sessionStorage.setItem("anew", String(at));
    } catch {}
    if (!anew) again();
    else if (!("__dotBoot" in window) && /\/dot\//.test((e.target as HTMLScriptElement).src)) plain(); // without React there is still the scene
  };
  addEventListener("error", lost, true);
  addEventListener("load", () => removeEventListener("error", lost, true));
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning className={geist.variable}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `(${early})(${[process.env.NODE_ENV === "production", PLACE, Object.fromEntries(PLAN.map((p) => [p.id, ground(p.bg)]))].map((x) => JSON.stringify(x)).join()})` }} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(personSchema) }}
        />
      </head>
      <body>
        <Shell>{children}</Shell>
        {/* Vercel counts the visits, PostHog hears what they look at and tap (lib/seen.ts). After everything else. */}
        {process.env.NODE_ENV === "production" && (
          <script
            dangerouslySetInnerHTML={{
              __html: `window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments)};addEventListener("load",function(){document.head.appendChild(Object.assign(document.createElement("script"),{src:"/_vercel/insights/script.js",async:true}));setTimeout(()=>(${seen})(${JSON.stringify(POSTHOG)}))})`,
            }}
          />
        )}
      </body>
    </html>
  );
}
