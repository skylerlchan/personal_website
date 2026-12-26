/**
 * Somebody who visits the front page. Needs a production build that is
 * running:
 *
 *   pnpm build && pnpm start
 *   pnpm test
 *
 * SITE=http://localhost:3005 tests another address, BROWSER=webkit as Safari
 * does it: see scripts/browser.mjs.
 */
import assert from "node:assert/strict";
import { after } from "node:test";
import { launch, safari, SITE } from "../scripts/browser.mjs";
import { LEG } from "../src/components/dot/track.ts";
import { STORY } from "../src/content/story.ts";

export { safari, SITE };
export const PHONE = { width: 390, height: 664 };
export const SIDEWAYS = { width: 844, height: 390 };
export const DESKTOP = { width: 1440, height: 900 };
export const IDS = STORY.map((s) => s.id);

const html = await fetch(SITE).then((r) => r.text(), () => "");
assert.ok(html.includes("/dot/boot-"), `no production build at ${SITE}: run "pnpm build && pnpm start" first`);

const browser = await launch();
after(() => browser.close());

export class Visitor {
  /** What the console complained about. */
  errors = [];

  /** `to` is what follows the address, `first` gets the page before it is opened. */
  static async come({ size = PHONE, to = "", first, ...options } = {}) {
    const touch = size !== DESKTOP;
    const context = await browser.newContext({ viewport: size, hasTouch: touch, isMobile: safari ? undefined : touch, ...options });
    const v = new Visitor();
    v.page = await context.newPage();
    v.page.on("console", (m) => m.type() === "error" && v.errors.push(m.text()));
    v.page.on("pageerror", (e) => v.errors.push(String(e)));
    // The counter of visits is only there on Vercel.
    await v.page.route("**/_vercel/**", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
    await first?.(v.page);
    await v.page.goto(`${SITE}/${to}`, { waitUntil: "commit" });
    return v;
  }
  /** Goodbye. `but`: complaints that belong to what was tried. */
  async leave(but) {
    await this.page.context().close();
    assert.deepEqual(this.errors.filter((e) => !but?.test(e)), [], "errors in the console");
  }

  wait(ms) {
    return this.page.waitForTimeout(ms);
  }
  /** Until the scene is up. */
  live() {
    return this.page.waitForFunction(() => window.__dot?.ready);
  }
  go(id) {
    return this.page.evaluate((i) => window.__dot.go(i), IDS.indexOf(id));
  }
  /** Move the page by so many stops, as a hand would, but at once. */
  scroll(stops) {
    return this.page.evaluate(
      (by) => {
        const box = document.querySelector(".dot-box");
        box.scrollTop += Math.round(by * document.querySelector(".dot-canvas").clientHeight);
      },
      stops * LEG,
    );
  }
  /** The world we are in, and whose words are to be read. */
  async where() {
    const [here, words] = await this.page.evaluate(() => [window.__dot.eye.here, [...document.querySelectorAll(".dot-w[data-on=true]")].filter((e) => +e.style.opacity > 0.98).map((e) => e.dataset.stop)]);
    return `${IDS[here]}, words: ${words.join(" and ") || "none"}`;
  }
  /** Until nothing moves any more. */
  async rest() {
    await this.wait(120);
    await this.page.waitForFunction(() => !window.__dot || window.__dot.eye.still, null, { timeout: 15000 });
    assert.ok(await this.page.evaluate(() => !!window.__dot), `the scene has gone: ${this.errors.join("\n")}`);
  }
  /** Come to rest, and be at this stop. */
  async at(id, why) {
    await this.rest();
    assert.equal(await this.where(), `${id}, words: ${id}`, why);
  }

  /** Which worlds we are in from now on, until the function that comes back is called. */
  async trace() {
    await this.page.evaluate(() => {
      const seen = (window.seen = new Set());
      const look = () => window.seen === seen && (seen.add(window.__dot.eye.here), requestAnimationFrame(look));
      look();
    });
    return async () => (await this.page.evaluate(() => [...window.seen, (window.seen = null)].slice(0, -1))).map((i) => IDS[i]);
  }

  tab(name) {
    return this.page.locator("[data-tab]", { hasText: name });
  }
  row(name) {
    return this.page.locator(".dot-pop [data-on=true] button", { hasText: name }).first();
  }
  /** The names of the windows that are up, if there are any. */
  rows() {
    return this.page.evaluate(() => ((up) => up && [...up.children].map((b) => b.textContent))(document.querySelector(".dot-pop [data-on=true]")));
  }
  /** Where a window is, from the left. */
  async place(name) {
    return (await this.row(name).boundingBox()).x;
  }

  /** A finger, only in Chromium: down on something, along a few places, and up again. Each is a locator or [x, y]. */
  async finger(...way) {
    this.touch ??= await this.page.context().newCDPSession(this.page);
    const put = (type, at) => this.touch.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [] });
    const place = async (to) => {
      if (Array.isArray(to)) return to;
      const r = await to.boundingBox();
      return [r.x + r.width / 2, r.y + r.height / 2];
    };
    let at = await place(way[0]);
    await put("touchStart", at);
    return {
      to: async (next, steps = 10) => {
        const end = await place(next);
        for (let i = 1; i <= steps; i++) {
          await put("touchMove", [at[0] + ((end[0] - at[0]) * i) / steps, at[1] + ((end[1] - at[1]) * i) / steps]);
          await this.wait(14);
        }
        at = end;
      },
      up: () => put("touchEnd"),
    };
  }
}
