/**
 * What visitors look at and tap, for PostHog (project skyler-chan.com).
 *
 * PostHog's own script is 120 kB, more than the whole first screen. This says
 * the same few things to the same address. It goes into the page as text
 * (layout.tsx), so it must not use anything else from this file.
 *
 * Nothing is kept on anybody's device and nothing says who they are: every
 * visit gets a number that is gone with the page. What people ask the chat and
 * what it answers goes along too, as it does to /asks.
 *
 * `?me` at the end of the address leaves this browser out of it, for good.
 */
export function seen(token: string) {
  try {
    if (/[?&]me\b/.test(location.search)) localStorage.setItem("me", "1");
    if (localStorage.getItem("me")) return;
  } catch {} // a browser that keeps nothing
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (!/(^|\.)skyler-chan\.com$/.test(location.hostname) || /^\/(asks|lab)/.test(location.pathname) || nav.webdriver || nav.globalPrivacyControl) return;

  // A version 7 UUID, the only kind PostHog takes for a session.
  const time = Date.now().toString(16).padStart(12, "0");
  const id = `${time.slice(0, 8)}-${time.slice(8)}-7${crypto.randomUUID().slice(15)}`;
  const ua = nav.userAgent;
  const is = (all: [string, RegExp][]) => all.find(([, r]) => r.test(ua))?.[0];
  const from = document.referrer && new URL(document.referrer).hostname;
  const query = new URLSearchParams(location.search);
  const always = {
    $session_id: id,
    $current_url: location.origin + location.pathname,
    $host: location.hostname,
    $pathname: location.pathname,
    $referrer: from ? document.referrer : "$direct",
    $referring_domain: from || "$direct",
    $device_type: /iPad|Tablet/.test(ua) ? "Tablet" : /Mobi/.test(ua) ? "Mobile" : "Desktop",
    $os: is([["iOS", /iPhone|iPad/], ["Android", /Android/], ["Mac OS X", /Mac/], ["Windows", /Windows/], ["Linux", /Linux/]]),
    $browser: is([["Instagram", /Instagram/], ["LinkedIn", /LinkedIn/], ["Facebook", /FBA[NV]/], ["Microsoft Edge", /Edg/], ["Firefox", /Firefox|FxiOS/], ["Chrome", /Chrome|CriOS/], ["Safari", /Safari/]]),
    $screen_width: screen.width,
    $screen_height: screen.height,
    utm_source: query.get("utm_source") ?? undefined,
    utm_campaign: query.get("utm_campaign") ?? undefined,
  };

  let batch: object[] = [];
  let soon = 0;
  const send = () => {
    clearTimeout(soon);
    soon = 0;
    if (!batch.length) return;
    const body = JSON.stringify({ api_key: token, batch });
    batch = [];
    // As plain text it needs no second trip to ask for leave, and it gets through while the page closes.
    fetch("https://us.i.posthog.com/batch/", { method: "POST", body, keepalive: true, headers: { "Content-Type": "text/plain" } }).catch(() => {});
  };
  const say = (event: string, properties: object = {}) => {
    batch.push({ event, distinct_id: id, timestamp: new Date().toISOString(), properties: { ...always, ...properties } });
    soon ||= window.setTimeout(send, 4000);
  };

  /** The scene somebody is at, and since when. */
  let scene: string | undefined;
  let since = 0;
  const past = () => {
    const seconds = Math.round((performance.now() - since) / 1000);
    if (scene && seconds > 0) say("saw scene", { scene, seconds });
    since = performance.now();
  };
  const look = () => {
    const now = document.querySelector<HTMLElement>('.dot-w[data-on="true"]')?.dataset.stop;
    if (!now || now === scene || document.hidden) return;
    past();
    scene = now;
  };
  const main = document.querySelector("main");
  if (main) new MutationObserver(look).observe(main, { attributes: true, attributeFilter: ["data-on"], subtree: true });

  say("$pageview");
  look();

  const tap = (kind: string, what?: string | null) => say("tapped", { kind, what: what?.trim(), scene });
  // The bar takes a finger for itself, and there is no click: see tabs.ts.
  document.addEventListener("pointerdown", (e) => {
    const t = (e.target as Element).closest?.("[data-tab]");
    if (t) tap("tab", t.querySelector("span")?.textContent);
  }, true);
  addEventListener("dot-jump", (e) => tap("window", `To ${(e as CustomEvent<string>).detail}`));
  addEventListener("dot-ask", (e) => say("asked the AI", { scene, question: (e as CustomEvent<string>).detail.slice(0, 2000) }));
  addEventListener("dot-answer", (e) => {
    const [question, answer] = (e as CustomEvent<string[]>).detail;
    say("the AI answered", { scene, question: question.slice(0, 2000), answer: answer.slice(0, 6000) });
  });
  document.addEventListener("click", (e) => {
    const t = (e.target as Element).closest?.<HTMLElement>("a, .ask-fab, .dot-more, .dot-cue");
    if (!t) return;
    if (t.matches(".ask-fab")) tap("chat", "Opened the chat");
    else if (t.matches(".dot-cue")) tap("arrow", "Scroll down arrow");
    else if (t.matches(".dot-more")) tap("more", t.ariaLabel);
    else {
      const { protocol, hostname, hash } = t as HTMLAnchorElement;
      tap(protocol === "mailto:" ? "email" : hostname === location.hostname ? "source" : "link", protocol === "mailto:" ? "Email" : hostname === location.hostname ? `Chat source ${hash.slice(1)}` : `${t.textContent} (${hostname})`);
    }
  }, true);

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return void (since = performance.now());
    past();
    send();
  });
  addEventListener("pagehide", () => {
    say("$pageleave");
    send();
  });
}
