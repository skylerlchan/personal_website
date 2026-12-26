/** The front page, as visitors use it. It knows no stop by its name, so it goes on working when stops are added, moved or removed. How to run it: visitor.mjs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAPTERS, STORY } from "../src/content/story.ts";
import { DESKTOP, IDS, PHONE, safari, SIDEWAYS, SITE, Visitor } from "./visitor.mjs";

const [first, last, N] = [IDS[0], IDS[IDS.length - 1], IDS.length];
const inside = IDS.slice(1, -1);
/** The parts of the page with the names of their windows. */
const PARTS = CHAPTERS.map((name) => ({ name, stops: STORY.filter((s) => s.chapter === name) })).filter((p) => p.stops.length);
const long = PARTS.reduce((a, b) => (b.stops.length > a.stops.length ? b : a));
const noFinger = { skip: safari && "only Chromium lets a test put a finger down" };
/** Any order will do, as long as it is the same every time. */
const mixed = (n) => Array.from({ length: n }, (_, k) => IDS[(k * k * 3 + k * 5 + 4) % N]).filter((id, k, all) => id !== all[k - 1]);

test("the first words are there before the scene, and stay when it is up", async () => {
  let let_go;
  const v = await Visitor.come({ first: (page) => page.route("**/dot/boot-*.js", (r) => new Promise((ok) => (let_go = ok)).then(() => r.continue())) });
  await v.page.waitForFunction((id) => getComputedStyle(document.getElementById(id)).opacity === "1", first);
  assert.equal(await v.page.evaluate(() => window.__dot), undefined);
  let_go();
  await v.live();
  await v.at(first);
  assert.equal(await v.page.evaluate(() => getComputedStyle(document.querySelector(".dot-bar")).visibility), "hidden", "the bar waits until somebody moves");
  await v.leave();
});

test("a swipe before the scene is there does not break it", async () => {
  let let_go;
  const v = await Visitor.come({ first: (page) => page.route("**/dot/boot-*.js", (r) => new Promise((ok) => (let_go = ok)).then(() => r.continue())) });
  await v.page.waitForFunction((id) => document.getElementById(id) && getComputedStyle(document.getElementById(id)).opacity === "1", first);
  await v.page.evaluate(() => (document.querySelector(".dot-box").scrollTop = 60));
  let_go();
  await v.live();
  await v.rest();
  assert.ok((await v.where()).startsWith(first));
  await v.go(inside[0]);
  await v.at(inside[0]);
  await v.leave();
});

test("the page scrolls both ways, stays where it is left, and has no end", async () => {
  const v = await Visitor.come();
  await v.live();
  await v.rest();
  const top = () => v.page.evaluate(() => document.querySelector(".dot-box").scrollTop);
  const start = await top();
  await v.scroll(0.45);
  const there = await top();
  await v.wait(1500);
  assert.equal(await top(), there, "nothing pulls it on or back");
  await v.scroll(-0.45);
  await v.at(first);
  assert.equal(await top(), start);
  await v.scroll(-1);
  await v.at(last, "up from the first comes the last");
  await v.scroll(1);
  await v.at(first, "and down from the last the first");
  await v.leave();
});

for (const [name, size] of [["phone", PHONE], ["desktop", DESKTOP]])
  test(`every stop opens onto any other, on a ${name}`, async (t) => {
    const v = await Visitor.come({ size });
    await v.live();
    let from = first;
    for (const id of mixed(3 * N)) {
      if (id === from) continue;
      const seen = await v.trace();
      await v.go(id);
      await v.at(id, `from ${from}`);
      assert.deepEqual((await seen()).filter((w) => w !== from && w !== id), [], `from ${from} to ${id} we pass through nothing else`);
      from = id;
    }
    const ms = await v.page.evaluate(
      (n) =>
        new Promise((done) => {
          const T = [];
          const tick = (t) => (T.push(t), T.length < 300 ? requestAnimationFrame(tick) : done(T.slice(1).map((x, i) => x - T[i]).sort((a, b) => a - b)));
          requestAnimationFrame(tick);
          [5, 2, 7].forEach((k, i) => setTimeout(() => window.__dot.go(k % n), 1500 * i));
        }),
      N,
    );
    t.diagnostic(`95% of the frames within ${ms[Math.floor(ms.length * 0.95)].toFixed(1)} ms, the longest ${ms.at(-1).toFixed(0)} ms`);
    await v.leave();
  });

test("one after the other, all the way round and back, by keyboard", async () => {
  const v = await Visitor.come({ size: DESKTOP });
  await v.live();
  await v.rest();
  for (const id of [...IDS.slice(1), first]) {
    await v.page.keyboard.press("ArrowDown");
    await v.at(id);
  }
  for (const [key, id] of [["ArrowUp", last], ["Home", first], ["Space", IDS[1]], ["Shift+Space", first], ["End", last]]) {
    await v.page.keyboard.press(key);
    await v.at(id, key);
  }
  // All of them have been running for a while. On another screen each is laid out anew.
  await v.page.setViewportSize({ width: 1280, height: 720 });
  await v.wait(2500);
  await v.at(last);
  await v.leave();
});

test("a tap on the way out falls through it, whether it is open or shut just now", async () => {
  const v = await Visitor.come();
  await v.live();
  await v.rest();
  for (const id of [...IDS.slice(1), first]) {
    const { x, y } = await v.page.evaluate(() => window.__dot.eye.hole ?? {});
    assert.ok(x > 0 && x < PHONE.width && y > 0 && y < PHONE.height, `there is a way out to ${id} on the screen`);
    await v.page.touchscreen.tap(x, y);
    await v.at(id);
  }
  await v.leave();
});

test("a change of mind on the way", async () => {
  const v = await Visitor.come();
  await v.live();
  const [a, b, c] = [inside[0], inside.at(-1), inside[inside.length >> 1]];
  await v.go(a);
  await v.at(a);
  for (const ms of [120, 420, 800]) {
    const seen = await v.trace();
    await v.go(b);
    await v.wait(ms);
    await v.go(c);
    await v.at(c, `after ${ms} ms`);
    assert.deepEqual((await seen()).filter((w) => ![a, b, c].includes(w)), []);
    await v.go(a);
    await v.at(a, "and back");
  }
  await v.leave();
});

test("a finger catches a leap, takes it back, and lets it go on", noFinger, async () => {
  const v = await Visitor.come();
  await v.live();
  const [a, b] = [inside[0], inside.at(-1)];
  await v.go(a);
  await v.at(a);
  await v.go(b);
  await v.wait(330);
  const f = await v.finger([200, 250]);
  await f.to([200, 620], 30);
  await f.up();
  const g = await v.finger([200, 250]);
  await g.to([200, 620], 30);
  await g.up();
  await v.rest();
  const back = await v.where();
  assert.ok(!back.startsWith(b), `pulled back out, but in ${back}`);
  // Only a tap: it goes on.
  await v.go(a);
  await v.at(a);
  await v.go(b);
  await v.wait(560);
  await (await v.finger([200, 330])).up();
  await v.at(b, "a tap does not strand it");
  await v.leave();
});

test("the bar: tap a part, tap a window, tap away", noFinger, async () => {
  const v = await Visitor.come();
  await v.live();
  await v.go(inside[0]);
  await v.at(inside[0]);
  for (const p of [...PARTS].reverse()) {
    for (const s of [p.stops[Math.min(2, p.stops.length - 1)], p.stops[0]]) { // both in sight, however many there are
      await v.tab(p.name).tap();
      if (p.stops.length > 1) {
        await v.wait(300);
        assert.deepEqual(await v.rows(), p.stops.map((s) => s.short), `a tap on ${p.name} brings up its windows`);
        await v.row(s.short).tap();
      }
      await v.at(s.id, `a tap on ${s.short}`);
      assert.equal(await v.rows(), null, "and they are gone");
      assert.equal(await v.page.locator("[aria-current] span").first().textContent(), p.name);
    }
  }
  const { id } = PARTS[0].stops[0];
  await v.tab("Contact").tap();
  await v.at(last, "a part of one stop leads straight there");
  await v.go(id);
  await v.at(id);
  if (long.stops.length > 1) {
    for (const [why, away] of [["a tap beside them", () => v.page.touchscreen.tap(195, 50)], ["a second tap on the name", () => v.tab(long.name).tap()]]) {
      await v.tab(long.name).tap();
      await v.wait(300);
      assert.ok(await v.rows());
      await away();
      await v.wait(300);
      assert.equal(await v.rows(), null, `${why} puts them away`);
      await v.at(id, "and goes nowhere");
    }
  }
  await v.leave();
});

test("a tap that puts the windows away does not press what had faded away", async () => {
  const v = await Visitor.come();
  await v.live();
  const [stop, at] = [last, () => v.page.locator(`#${last} a`).last()];
  await v.go(stop);
  await v.at(stop);
  let went = 0;
  v.page.context().on("page", (p) => (went++, p.close()));
  await v.page.context().route((u) => !u.href.startsWith(SITE), (r) => r.fulfill({ body: "" }));
  const { x, y, width, height } = await at().boundingBox();
  // Some row leaves it free.
  for (const p of PARTS.filter((p) => p.stops.length > 1)) {
    await v.tab(p.name).tap();
    await v.wait(400);
    const [px, py] = [x + width / 2, y + height / 2];
    if (await v.page.evaluate(([x, y]) => !!document.elementFromPoint(x, y).closest(".dot-pop"), [px, py])) continue;
    await v.page.touchscreen.tap(px, py);
    await v.wait(600);
    assert.deepEqual([went, await v.rows()], [0, null], "the row goes, and nothing else happens");
    await v.page.touchscreen.tap(px, py);
    await v.wait(600);
    assert.equal(went, 1, "with the words back the link works");
    return v.leave();
  }
  await v.leave();
});

test("once, wherever somebody stops to read, the windows look out over the bar", async () => {
  const v = await Visitor.come();
  await v.live();
  await v.wait(4000);
  await v.scroll(1.02); // the page does not snap: hardly anybody stops right on a stop
  const bar = await v.page.locator(".dot-bar").boundingBox();
  const clip = { x: bar.x + 20, y: bar.y - 17, width: bar.width - 40, height: 12 };
  await v.wait(600);
  const looks = new Set();
  for (let i = 0; i < 40; i++) {
    looks.add((await v.page.screenshot({ clip })).toString("base64"));
    await v.wait(150);
  }
  assert.ok(looks.size > 8, `${looks.size} different looks`);
  await v.leave();
});

test("the bar in one stroke: along the names, up to a window, let go", noFinger, async () => {
  const v = await Visitor.come();
  await v.live();
  await v.go(inside[0]);
  await v.at(inside[0]);
  const some = PARTS.filter((p) => p.stops.length > 1);
  const f = await v.finger(v.tab(some.at(-1).name));
  for (const p of [...some].reverse()) {
    await f.to(v.tab(p.name));
    await v.wait(300);
    assert.deepEqual(await v.rows(), p.stops.map((s) => s.short), `on ${p.name}`);
  }
  assert.ok((await v.where()).startsWith(inside[0]), "nothing moves before it lets go");
  const end = some[0].stops.at(-1);
  await f.to(v.row(end.short));
  await v.wait(150);
  await f.up();
  await v.at(end.id, "let go on a window");
  // On its way up it crosses the name of another part. That does not count.
  const g = await v.finger(v.tab(long.name));
  await v.wait(300);
  const goal = long.stops[Math.min(4, long.stops.length) - 1];
  await g.to(v.row(goal.short), 12);
  await v.wait(150);
  await g.up();
  await v.at(goal.id, "across another name");
  // Somebody who scrolls and only happens to begin there is not thrown anywhere.
  const flick = await v.finger(v.tab(long.name));
  const { x, y } = await v.tab(long.name).boundingBox();
  await flick.to([x + 30, y - 110], 7);
  await flick.up();
  await v.wait(500);
  assert.ok((await v.where()).startsWith(goal.id), "a flick up the page picks nothing");
  await v.leave();
});

test("a row that is too long is pushed, glides, and picks nothing by accident", noFinger, async (t) => {
  const v = await Visitor.come({ size: { width: 320, height: 568 } });
  await v.live();
  const start = long.stops[0].id;
  await v.go(start);
  await v.at(start);
  await v.tab(long.name).tap();
  await v.wait(600);
  const size = await v.page.evaluate(() => ((e) => [e.clientWidth, e.children.length * e.children[0].offsetWidth])(document.querySelector(".dot-pop [data-on=true]")));
  if (size[1] < size[0]) return t.skip("no part has that many stops");
  const top = () => v.page.evaluate(() => document.querySelector(".dot-box").scrollTop);
  const [one, end] = [long.stops[0].short, long.stops.at(-1).short];
  const was = [await v.place(one), await top()];
  const { y } = await v.row(one).boundingBox();
  const swipe = async (x, by, steps = 6) => {
    const f = await v.finger([x, y + 30]);
    await f.to([x + by, y + 26], steps);
    await f.up();
  };
  await swipe(100, 120, 20);
  await v.wait(700);
  assert.ok(Math.abs((await v.place(one)) - was[0]) < 1, "past its end it gives, and comes back");
  await swipe(250, -70);
  const [let_go, then] = [await v.place(one), await v.wait(200).then(() => v.place(one))];
  assert.ok(let_go < was[0] - 40, "it goes with the finger");
  assert.ok(then < let_go - 2, `and on when that has gone: ${let_go}, ${then}`);
  // A finger that comes down on a gliding row stops it.
  await v.wait(500);
  await swipe(100, 90, 4);
  await v.page.touchscreen.tap(160, y + 30);
  await v.wait(300);
  assert.ok(await v.rows(), "no window is picked by it");
  for (let i = 0; i < Math.ceil(size[1] / size[0]) + 1; i++) await swipe(280, -240);
  await v.wait(900);
  assert.equal(await top(), was[1], "the page behind has not moved");
  assert.ok((await v.where()).startsWith(start), "and we are where we were");
  await v.row(end).tap();
  await v.at(long.stops.at(-1).id, "the last one can be reached");
  // By wheel.
  await v.tab(long.name).tap();
  await v.wait(600);
  const at = await v.place(end);
  await v.page.mouse.move(160, y + 30);
  await v.page.mouse.wheel(0, -120);
  await v.wait(500);
  assert.ok((await v.place(end)) > at + 40 && (await v.rows()), "the wheel moves it too");
  // Up and down a finger scrolls the page, on the windows as anywhere else.
  const before = await top();
  const f = await v.finger([160, y + 30]);
  await f.to([164, y - 200], 14);
  await f.up();
  assert.ok((await top()) > before + 100, "the page scrolls");
  assert.equal(await v.rows(), null, "and the windows are gone");
  await v.leave();
});

test("the bar by keyboard, and where the focus goes", async () => {
  const v = await Visitor.come({ size: DESKTOP });
  await v.live();
  await v.go(first === inside[0] ? last : inside[0]);
  await v.rest();
  await v.tab(long.name).focus();
  const { keyboard } = v.page;
  await keyboard.press("ArrowUp");
  await v.wait(300);
  assert.deepEqual(await v.rows(), long.stops.map((s) => s.short));
  assert.equal(await v.page.evaluate(() => document.activeElement.textContent), long.stops[0].short);
  if (long.stops.length > 1) await keyboard.press("ArrowDown");
  await keyboard.press("Enter");
  const to = long.stops[Math.min(1, long.stops.length - 1)];
  await v.at(to.id);
  assert.equal(await v.page.evaluate(() => document.activeElement.id), to.id, "the focus is on the words of the stop");
  if (to.entry) {
    // Safari only goes to buttons with the Option key down.
    await keyboard.press(safari ? "Alt+Tab" : "Tab");
    assert.match(await v.page.evaluate(() => document.activeElement.getAttribute("aria-label") ?? ""), /^More about/);
    await v.at(to.id, "and going on by Tab does not leave it");
  }
  // Going on takes the focus along. Left on a button that has gone, it would open the story of another stop.
  const on = () => v.page.evaluate(() => document.activeElement.closest(".dot-w")?.id);
  const next = IDS[(IDS.indexOf(to.id) + 1) % N];
  await keyboard.press("ArrowDown");
  await v.at(next);
  assert.equal(await on(), next);
  await v.page.mouse.move(DESKTOP.width / 2, DESKTOP.height / 3);
  for (let i = 0; i < 12; i++) {
    await v.page.mouse.wheel(0, DESKTOP.height * 0.14);
    await v.wait(16);
  }
  await v.rest();
  assert.equal(await on(), (await v.where()).split(",")[0], "by wheel too");
  // A mouse that rests on a name sees its windows, may go up to them, and takes them away with it.
  const { mouse } = v.page;
  const point = async (at) => mouse.move(...((r) => [r.x + r.width / 2, r.y + r.height / 2])(await at.boundingBox()), { steps: 5 });
  await point(v.tab(long.name));
  await v.wait(600);
  assert.ok(await v.rows(), "pointing is enough");
  await point(v.row(long.stops[0].short));
  await v.wait(500);
  assert.ok(await v.rows(), "on the way up they stay");
  await mouse.move(300, 200);
  await v.wait(600);
  assert.equal(await v.rows(), null, "and then they go");
  // Into the chat and out of it.
  await v.page.locator(".ask-fab").focus();
  await keyboard.press("Enter");
  await v.page.waitForFunction(() => document.activeElement.closest(".drawer"));
  await keyboard.press("Escape");
  await v.page.waitForFunction(() => document.activeElement.matches(".ask-fab"));
  await v.leave();
});

test("a link to a stop opens there", async () => {
  for (const size of [PHONE, DESKTOP]) {
    for (const id of [IDS[1], inside.at(-1), last]) {
      const v = await Visitor.come({ size, to: `#${id}` });
      await v.live();
      await v.at(id, "as the first thing");
      await v.leave();
    }
    const v = await Visitor.come({ size, to: `#${IDS[1]}` });
    await v.live();
    await v.at(IDS[1]);
    await v.page.evaluate((id) => (location.hash = id), last);
    await v.at(last, "the address changed by hand");
    await v.page.goBack();
    await v.at(IDS[1], "and back");
    await v.leave();
  }
});

test("a reload keeps the place, and shows its words at once", async () => {
  const v = await Visitor.come();
  await v.live();
  const id = inside.at(-2) ?? last;
  await v.go(id);
  await v.at(id);
  await v.page.reload({ waitUntil: "commit" });
  await v.page.waitForFunction((x) => document.getElementById(x) && getComputedStyle(document.getElementById(x)).opacity === "1", id);
  await v.live();
  await v.at(id);
  await v.leave();
});

test("in a browser that keeps nothing a reload starts from the top", async () => {
  const refuse = () => Object.defineProperty(window, "sessionStorage", { get: () => { throw new DOMException("no", "SecurityError"); } });
  const v = await Visitor.come({ first: (page) => page.addInitScript(refuse) });
  await v.live();
  await v.go(inside[0]);
  await v.at(inside[0]);
  await v.page.reload({ waitUntil: "commit" });
  await v.live();
  await v.at(first);
  await v.leave(); // and nothing has complained: then the first words were up at once too
});

test("turning the phone keeps the stop, also in the middle of a leap", async () => {
  const v = await Visitor.come();
  await v.live();
  await v.go(inside[0]);
  await v.at(inside[0]);
  await v.page.setViewportSize(SIDEWAYS);
  await v.at(inside[0]);
  await v.go(inside.at(-1));
  await v.wait(350);
  await v.page.setViewportSize(PHONE);
  await v.at(inside.at(-1));
  await v.leave();
});

test("a page that gets its true size late, and without a word, is laid out for that", async () => {
  // That is how it goes when a link starts Safari.
  const tall = { width: 390, height: 844 };
  let let_go;
  const v = await Visitor.come({
    size: tall,
    first: async (page) => {
      await page.addInitScript(() => addEventListener("resize", (e) => e.stopImmediatePropagation(), true));
      await page.route("**/dot/boot-*.js", (r) => new Promise((ok) => (let_go = ok)).then(() => r.continue()));
    },
  });
  const drawn = (h) => v.page.waitForFunction((h) => ((c) => c.clientHeight === h && Math.abs(c.width / c.height - c.clientWidth / h) < 0.01)(document.querySelector(".dot-canvas")), h, { timeout: 5000 });
  await drawn(tall.height);
  await v.page.setViewportSize(PHONE);
  await drawn(PHONE.height); // by the pen
  let_go();
  await v.live();
  await v.at(first);
  await v.page.setViewportSize(tall);
  await drawn(tall.height); // and by the scene
  await v.at(first);
  await v.go(inside[0]);
  await v.at(inside[0]);
  await v.page.setViewportSize(PHONE);
  await drawn(PHONE.height);
  await v.at(inside[0]);
  await v.leave();
});

test("More opens the whole story of every stop that has one", async () => {
  const v = await Visitor.come();
  await v.live();
  for (const s of STORY.filter((s) => s.entry)) {
    await v.go(s.id);
    await v.at(s.id);
    await v.page.locator(`#${s.id} .dot-more`).click();
    const story = v.page.locator(".dot-panel[data-open=true] .dot-story");
    await story.waitFor();
    assert.ok((await story.textContent()).length > 60, s.id);
    await v.page.keyboard.press("Escape");
    await v.wait(120);
    assert.equal(await v.page.evaluate(() => document.activeElement.className), "dot-more", "the focus goes back to it");
  }
  await v.leave();
});

test("a source in the chat closes it and leaps to its stop", async () => {
  const s = STORY.find((s) => s.entry && s.id !== IDS[1] && s.title === s.short) ?? STORY.find((s) => s.entry);
  const v = await Visitor.come({ first: (page) => page.route("**/api/chat", (r) => r.fulfill({ contentType: "text/plain", body: `That is ${s.title}. It is on this page.` })) });
  await v.live();
  await v.go(IDS[1]);
  await v.at(IDS[1]);
  await v.page.locator(".ask-fab").click();
  await v.page.locator(".drawer:focus").waitFor(); // before that the first key may go astray
  await v.page.locator(".mind-form textarea").fill(`What is ${s.title}?`);
  await v.page.keyboard.press("Enter");
  await v.page.locator(`.mind-src a[href$="#${s.id}"]`).click();
  await v.wait(400);
  await v.at(s.id);
  await v.leave();
});

test("with reduced motion there are no falls, only the stops", async () => {
  const v = await Visitor.come({ reducedMotion: "reduce" });
  await v.live();
  await v.at(first);
  await v.go(inside.at(-1));
  await v.wait(500);
  await v.at(inside.at(-1));
  await v.page.keyboard.press("ArrowDown");
  await v.wait(500);
  await v.at(last);
  await v.leave();
});

test("words and windows fit on every screen", async () => {
  for (const [width, height] of [[320, 568], [360, 600], [390, 844], [430, 932], [820, 1180], [844, 390], [750, 342], [667, 331], [1280, 640], [1920, 1080]]) {
    // Without falls it is quicker.
    const v = await Visitor.come({ size: { width, height }, reducedMotion: "reduce" });
    await v.live();
    for (const id of IDS.slice(1)) {
      await v.go(id);
      await v.wait(450);
      await v.at(id);
      const wrong = await v.page.evaluate((id) => {
        const box = (e) => e.getBoundingClientRect();
        const bars = [...document.querySelectorAll(".ask-fab, .dot-bar")].map(box);
        const out = [];
        for (const e of document.querySelectorAll(`#${id} [data-line]`))
          for (const r of e.getClientRects()) {
            if (r.left < 0 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > innerHeight) out.push(`"${e.textContent}" leaves the screen`);
            if (bars.some((b) => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top)) out.push(`"${e.textContent}" runs into the bar`);
          }
        return [...new Set(out)];
      }, id);
      assert.deepEqual(wrong, [], `${id} at ${width}x${height}`);
    }
    if (long.stops.length > 1) {
      await v.tab(long.name).focus();
      await v.page.keyboard.press("ArrowUp");
      await v.wait(400);
      for (const key of ["Home", "End"]) {
        await v.page.keyboard.press(key);
        await v.wait(700);
        const wrong = await v.page.evaluate(() => {
          const [r, up] = [document.activeElement, document.querySelector(".dot-pop [data-on=true]")].map((e) => e.getBoundingClientRect());
          const all = r.left >= up.left - 1 && r.right <= up.right + 1 && up.left >= 0 && up.right <= innerWidth && up.top >= 0 && r.width >= 44 && r.height >= 44;
          return all ? null : JSON.stringify([r, up]);
        });
        assert.equal(wrong, null, `the windows of ${long.name} at ${width}x${height}, ${key}`);
      }
    }
    await v.leave();
  }
});

/** The files of all pictures but the first. */
const pictures = /\/dot\/(?!boot-|chunk-)/;
const lost = /Failed to load|dynamically imported module|access control|Importing a module|ERR_/;

test("the line is gone while the page loads: once it is back, so is everything", async () => {
  let gone = true;
  const v = await Visitor.come({ first: (page) => page.route(/./, (r) => (gone && r.request().resourceType() !== "document" ? r.abort() : r.fallback())) });
  await v.page.waitForFunction((id) => document.getElementById(id), last);
  await v.wait(700);
  gone = false;
  await v.live();
  await v.leave(lost);
});

test("React's files wait for those of the scene, but not when somebody taps Ask", async () => {
  const asked = [];
  const v = await Visitor.come({
    first: (page) => {
      page.on("request", (r) => /_next.*\.js/.test(r.url()) && asked.push(r.url()));
      return page.route("**/dot/*.js", () => {});
    },
  });
  await v.page.waitForFunction((id) => getComputedStyle(document.getElementById(id)).opacity === "1", first);
  await v.wait(700);
  assert.deepEqual(asked, []);
  await v.page.locator(".ask-fab").click();
  await v.page.locator(".drawer[data-open=true]").waitFor({ timeout: 1500 });
  assert.equal(await v.page.evaluate(() => window.__dot), undefined, "the chat is open, though there is no scene yet");
  await v.leave();
});

test("a file of React does not come: the page is loaded anew, and then it does", async () => {
  let opened = 0;
  const v = await Visitor.come({
    first: (page) => {
      page.on("request", (r) => r.isNavigationRequest() && opened++);
      return page.route("**/_next/static/chunks/*.js", (r) => (opened < 2 ? r.abort() : r.fallback()));
    },
  });
  await v.page.waitForFunction(() => performance.getEntriesByType("navigation")[0]?.type === "reload" && window.__dot?.ready);
  await v.page.locator(".ask-fab").click();
  await v.page.locator(".drawer[data-open=true]").waitFor();
  assert.equal(opened, 2);
  await v.leave(lost);
});

test("the line is gone when the chat is fetched: a tap brings it all the same", async () => {
  let gone = false;
  const v = await Visitor.come({ first: (page) => page.route(/./, (r) => (gone ? r.abort() : r.fallback())) });
  await v.live();
  // It comes by itself a while after the page. The bundler never asks twice for a file, so then only a new page helps: it opens at the same stop.
  gone = true;
  await v.wait(5000);
  gone = false;
  await v.go(last);
  await v.at(last);
  await v.page.evaluate(() => (window.old = true));
  await v.page.locator(".ask-fab").click();
  await v.page.waitForFunction(() => !window.old && window.__dot?.ready);
  await v.at(last);
  await v.page.locator(".ask-fab").click();
  await v.page.locator(".drawer[data-open=true]").waitFor();
  await v.leave(lost);
});

test("pictures that come late: the page waits at a stop, and goes on by itself", async () => {
  let open = false;
  const v = await Visitor.come({ first: (page) => page.route(pictures, (r) => (open ? r.continue() : r.abort())) });
  await v.live();
  await v.go(inside[1] ?? last);
  await v.wait(1200);
  assert.equal(await v.where(), `${first}, words: ${first}`, "no line: it stays");
  open = true;
  await v.page.waitForFunction((i) => window.__dot.eye.here === i, IDS.indexOf(inside[1] ?? last));
  await v.at(inside[1] ?? last, "and goes there once the picture has come");
  await v.leave(lost);
});

test("a new version comes online while the page is open: on with that one, at the same stop", async () => {
  /** How often the page was opened, and how many pictures it got the first time: the one it opens at, and then the old files are gone. */
  let [opened, got] = [0, 0];
  let news = true;
  const v = await Visitor.come({
    to: `#${inside[0]}`,
    first: async (page) => {
      page.on("request", (r) => r.isNavigationRequest() && opened++);
      await page.route(/\/dot\/(?!chunk-)/, (r) => {
        const old = opened < 2 || !news;
        const gone = r.request().method() === "HEAD" || (pictures.test(r.request().url()) && got++ > 0);
        return old && gone ? r.fulfill({ status: 404 }) : r.continue();
      });
    },
  });
  await v.live();
  await v.at(inside[0]);
  await v.page.waitForFunction(() => performance.getEntriesByType("navigation")[0].type === "reload" && window.__dot?.ready);
  await v.at(inside[0]);
  await v.go(last);
  await v.at(last, "everything is there again");
  // And if that brings the same old page, it does not go on for ever.
  await v.page.evaluate(() => sessionStorage.clear());
  [opened, got, news] = [0, 0, false];
  await v.page.goto(`${SITE}/`);
  await v.wait(16000);
  assert.equal(opened, 2);
  await v.leave(lost);
});

test("a picture that this device cannot draw leaves its ground, and all the others", async () => {
  // Whichever is fetched first gets a class that breaks as it is made.
  let broken = null;
  const v = await Visitor.come({
    first: (page) =>
      page.route(pictures, async (r) => {
        const url = r.request().url();
        if ((broken ??= url) !== url) return r.continue();
        const code = await (await r.fetch()).text();
        const names = code.match(/export\s*\{([^}]*)\}/)[1].split(",").map((x) => x.trim().split(" as ").pop());
        await r.fulfill({ contentType: "text/javascript", body: names.map((n) => `export class ${n} { constructor() { throw new Error("not on this chip"); } }`).join("\n") });
      }),
  });
  await v.live();
  await v.wait(2000);
  for (const id of [...IDS.slice(1), first]) {
    await v.go(id);
    await v.at(id);
  }
  assert.ok(broken);
  await v.leave(/not on this chip/);
});

test("no picture, no WebGL, no script: the same words as a plain page", async () => {
  const id = inside.at(-1);
  const inView = (v) => v.page.evaluate((x) => Math.abs(document.getElementById(x).getBoundingClientRect().top) < 4, id);
  const plain = (v) => v.page.waitForFunction(() => window.__dot === null);
  {
    const v = await Visitor.come({ to: `#${id}`, javaScriptEnabled: false });
    await v.page.waitForLoadState();
    const { y } = await v.page.locator(`#${id}`).boundingBox();
    assert.ok(Math.abs(y) < 4, "without script a link still leads there");
    await v.leave();
  }
  {
    const v = await Visitor.come({
      to: `#${id}`,
      first: (page) =>
        page.addInitScript(() => {
          const get = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (kind, ...a) {
            return kind === "webgl2" ? null : get.call(this, kind, ...a);
          };
        }),
    });
    await plain(v);
    await v.wait(600);
    assert.ok(await inView(v), "without WebGL too");
    await v.leave(/WebGL/);
  }
  {
    const v = await Visitor.come({
      first: (page) =>
        page.addInitScript(() => {
          const draw = WebGL2RenderingContext.prototype.drawElements;
          WebGL2RenderingContext.prototype.drawElements = function (...a) {
            if (window.gone) throw new Error("the chip went away");
            return draw.apply(this, a);
          };
        }),
    });
    await v.live();
    await v.page.evaluate(() => (window.gone = true));
    await plain(v);
    const heights = await v.page.evaluate(() => [...document.querySelectorAll(".dot-w")].map((e) => e.getBoundingClientRect().height));
    assert.ok(heights.every((h) => h > 100), "when drawing fails on the way");
    await v.leave(/the chip went away/);
  }
});

test("a page enlarged until nothing fits is a plain one, and with more room the scene is back", async () => {
  const small = { width: 427, height: 240 };
  const v = await Visitor.come({ size: small });
  const flat = () => v.page.waitForFunction(() => window.__dot === null && document.querySelector(".dot").dataset.flat === "");
  await flat();
  await v.page.setViewportSize(DESKTOP);
  await v.live();
  await v.go(inside[0]);
  await v.at(inside[0]);
  await v.page.setViewportSize(small);
  await flat();
  assert.ok(await v.page.evaluate((id) => Math.abs(document.getElementById(id).getBoundingClientRect().top) < 4, inside[0]), "at the same stop");
  await v.page.setViewportSize(DESKTOP);
  await v.live();
  await v.at(inside[0]);
  await v.leave();
});

test("every stop is in the page itself, for those who only read", async () => {
  const html = await fetch(SITE).then((r) => r.text());
  for (const s of STORY) assert.ok(html.includes(`id="${s.id}"`), s.id);
});

/** Somebody goes to every stop once. */
const round = async (v) => {
  for (const id of [...IDS.slice(1), first]) {
    await v.go(id);
    await v.at(id);
  }
};

test("a phone that does everything on one thread", async () => {
  const v = await Visitor.come({
    first: (page) =>
      page.addInitScript(() => {
        const P = WebGL2RenderingContext.prototype;
        const get = P.getExtension;
        P.getExtension = function (name) {
          return name === "KHR_parallel_shader_compile" ? null : get.call(this, name);
        };
      }),
  });
  await v.live();
  await round(v);
  await v.leave();
});

test("a picture whose shader this chip cannot build, and takes its time to say so", async () => {
  let broken = null;
  const v = await Visitor.come({
    first: async (page) => {
      await page.addInitScript(() => {
        const P = WebGL2RenderingContext.prototype;
        const ask = P.getProgramParameter;
        P.getProgramParameter = function (program, what) {
          if (what === this.LINK_STATUS) for (const end = performance.now() + 8; performance.now() < end; );
          return ask.call(this, program, what);
        };
      });
      await page.route(pictures, async (r) => {
        const code = await (await r.fetch()).text();
        const bad = !broken && code.includes("void main(){");
        if (bad) broken = r.request().url();
        await r.fulfill({ contentType: "text/javascript", body: bad ? code.replace("void main(){", "void main(){nonsense;") : code });
      });
    },
  });
  await v.live();
  await v.wait(2000);
  await round(v);
  assert.ok(broken);
  await v.leave(/nonsense/);
});

test("the pen writes the greeting before the scene is there", async () => {
  const v = await Visitor.come({ first: (page) => page.route("**/dot/boot-*.js", () => {}) });
  await v.page.waitForFunction((id) => getComputedStyle(document.getElementById(id)).opacity === "1", first);
  await v.wait(1200);
  const light = await v.page.evaluate(
    () =>
      new Promise((ok) =>
        requestAnimationFrame(() => {
          const gl = document.querySelector(".dot-canvas").getContext("webgl2");
          const [w, h] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
          const p = new Uint8Array(w * h * 4);
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, p);
          let n = 0;
          for (let i = 0; i < p.length; i += 4) if (p[i] > 200 && p[i + 2] > 180) n++;
          ok(n / (w * h));
        }),
      ),
  );
  assert.ok(light > 0.01, `only ${(light * 100).toFixed(2)}% of the canvas is written on`);
  await v.leave();
});

test("where no frames run, in a tab behind the one in front, the canvas keeps its ground", async () => {
  const v = await Visitor.come({
    first: (page) =>
      page.addInitScript(() => {
        Object.defineProperty(document, "hidden", { get: () => true });
        window.requestAnimationFrame = () => 0;
      }),
  });
  await v.page.waitForFunction(() => window.__dot, null, { polling: 50 });
  const corner = () => v.page.screenshot({ clip: { x: 0, y: 0, width: 24, height: 24 } });
  const was = await corner();
  for (let i = 0; i < 30; i++) {
    assert.ok((await corner()).equals(was), "somebody who comes to the page now sees the ground of another picture");
    await v.wait(80);
  }
  await v.leave();
});

/** Where the way out of every picture is. */
const ways = async (v) => {
  const all = [];
  for (const id of [...IDS.slice(1), IDS[0]]) {
    await v.go(id);
    await v.at(id);
    all.push([id, await v.page.evaluate(() => [window.__dot.eye.hole.x, window.__dot.eye.hole.y, window.__dot.eye.hole.r])]);
  }
  return all;
};
test("letters that come after the scene: every picture is laid out for them all the same", async () => {
  const still = { reducedMotion: "reduce" };
  const a = await Visitor.come(still);
  await a.live();
  const right = await ways(a);
  await a.leave();
  let come;
  const line = new Promise((ok) => (come = ok));
  const v = await Visitor.come({ ...still, first: (page) => page.route(/woff2/, (r) => line.then(() => r.continue())) });
  await v.live();
  await ways(v);
  come();
  await v.wait(1000);
  for (const [i, [id, way]] of (await ways(v)).entries()) way.forEach((x, k) => assert.ok(Math.abs(x - right[i][1][k]) < 0.5, `${id}: ${way.map(Math.round)} instead of ${right[i][1].map(Math.round)}`));
  await v.leave();
});

test("a link to a piece of text, as search engines make them, opens at rest and stays there", async () => {
  const words = STORY.at(-3).title.split(" ")[0];
  const v = await Visitor.come({ to: `#:~:text=${encodeURIComponent(words)}` });
  await v.live();
  await v.wait(1500);
  await v.at(first);
  await v.scroll(1);
  await v.wait(300);
  await v.rest();
  await v.leave();
});

test("a file of React never comes: the scene is there all the same", async () => {
  let gone = "";
  const v = await Visitor.come({
    first: (page) =>
      page.route(/_next\/.*\.js/, async (r) => {
        // Always the same one, on the second try too.
        gone ||= r.request().url();
        return r.request().url() === gone ? r.abort() : r.fallback();
      }),
  });
  await v.wait(3000);
  await v.live();
  await v.scroll(1);
  await v.at(IDS[1]);
  await v.leave(lost);
});

test("a tap into the chat while it still opens does not close it", async () => {
  const v = await Visitor.come();
  await v.live();
  await v.wait(1500);
  await v.page.locator(".ask-fab").click();
  await v.wait(250);
  await v.page.mouse.click(PHONE.width / 2, PHONE.height - 60);
  await v.wait(700);
  assert.equal(await v.page.locator(".drawer[data-open=true]").count(), 1);
  await v.leave();
});

test("the pictures never come: the page goes on without them", async () => {
  const v = await Visitor.come({ first: (page) => page.route(pictures, (r) => r.abort()) });
  await v.live();
  await v.scroll(1);
  await v.page.waitForFunction(() => window.__dot.eye.here === 1, null, { timeout: 25000 });
  await v.at(IDS[1]);
  await v.leave(lost);
});
