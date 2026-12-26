# The woodcut style

How the home page looks and moves, and how to make more of it. Code: `src/components/dot/`.

**In one line:** a woodcut that moves. Three inks, bold engraved objects, one ribbon running through everything, and every picture hidden in a small round detail of the picture before it.

## 1. Look

| Ink | Hex | In code |
|---|---|---|
| Ink | `#100e0d` | `INK` |
| Cream | `#f4efe6` | `CREAM` |
| Orange | `#e8542b` | `ORANGE` |

- **Three inks, nothing else.** No greys, gradients, transparency tricks or glow.
- **Tone comes only from engraved lines.** Their spacing stays the same on screen while you zoom: closer up, new lines grow between the old ones. One function does this everywhere, `eng()` in `engrave.ts`.
- **One flat ground per picture.** Two in a row look best on different ones.
- **Orange is precious** on ink and cream: the ribbon and at most one other thing.
- **Bold.** Big black masses, bright lit faces, strong outlines. Never thin, quiet line art.
- **One hero.** Recognisable in one second, even as a thumbnail. Real proportions and the telling details of the real object, few supporting parts, plenty of empty ground.
- **Light from the upper left**, `key` about `[-0.45, 0.85, 0.5]`. Cast shadows make things sit.
- **No** logos, photos, cards, tiles, fake interface text, or numbers that are not facts.

## 2. Motion

- **Alive at rest.** Something physical is always happening, with weight and real timing, looping without a seam.
- **It builds itself as you arrive**, along the ribbon: things rise, unfold and roll in. `arrive` runs 0 to 1; we pass the window at about 0.5.
- **It lets go as you leave.** `leave` runs 0 to 1. The way out holds still and faces you.
- **Scrubbed by the scroll.** The page scrolls freely, both ways, and never snaps. Everything must be right at any position, because any position can be where someone stops.
- **Slow turns only.** Between two neighbours the camera turns as far as the ribbon needs to run on, and never more than 0.75 radians. On a leap to any other picture it does not turn at all: that one stands upright in the window. Nothing flashes.
- With reduced motion there are no falls, only a short fade between still pictures.

## 3. The ribbon

One line, the same one in every picture. It is never decoration: it is a road, a kerb, a rope, a string.

- It comes in over the rim of the window at angle `inA` and ends on the rim of the way out at `outA`. `lay()` does both ends.
- It takes the one ink that neither ground uses, so it turns over on the way to change colour. `line` in `plan.ts` asks for another one.
- Where the end of one ribbon does not meet the start of the next, a loop of it is tied around the window between them. That happens by itself.
- About 8 to 40 px wide where it matters, tapering to the way out.

## 4. The way out

- A round detail that belongs to the hero: an eye, a lamp, a coin, a ball.
- 17 to 34 px in radius on a phone, 26 to 50 on a desktop, with a clear rim. Nothing in front of it.
- The next picture is alive inside it, small, before you fall in: whoever stands there can see that it goes on. A way out may be shut, but then it opens by itself every few seconds. The coin shows its sign while that stands upright, and the next picture while it would be upside down.
- **It opens onto any picture, not only the next one.** Tap a name and the picture inside changes: the new one grows out of the middle of the old one, with the ribbon tied in a loop around it. Then we fall straight in and pass nothing else.
- So every picture has to look right through the way out of every other one. Three things in `world.ts` help: `into` is the ground that is inside right now. `ajar` goes to 1 when a finger is on a name: a way out that is shut or hidden then shows itself at once. `centre()` says what is to be in the middle of the window, for a picture whose hero does not stand in the middle of its own screen.

## 5. Words

- Geist. Title 650 weight, tight spacing (`-0.045em`). Text 470.
- First the highlight: a name and one or two short sentences. The rest is behind "More".
- Every picture but the greeting and Say hi belongs to a chapter: Work, Projects or Fun. They are `CHAPTERS` in `story.ts`, in the order of the page.
- Level, large and still. They never ride, tilt or crop, and nothing passes behind them.
- Sentence case. No small spaced capitals.
- The button, the bar and the glass its windows rise on float over the picture as panes of glass (`glass.ts`). With reduced motion they are flat ink.

### The bar

- The way around and the scrollbar in one: Work, Projects, Fun, Contact, and under each name a mark for each of its stops.
- Touch a name, or rest a mouse on it, and its stops rise from behind the bar as a row of small round windows, each with its picture alive in it and its name below. The one we are at has a ring: orange, on orange cream. Tap one: there. A finger may also slide along the names and up to a window in one stroke. If it is still flying upward when it lets go, that was a scroll, and picks nothing.
- A window keeps its size (`SIZE`), however many there are. As many as fit stand still. More than that are a row to push: it glides, gives a little at its ends, and the last one in sight is cut in half (`row.ts`). A tap picks, a push never does.
- They go when one is chosen, on a tap beside them and on a scroll, and with the mouse if that has only pointed. The words underneath make way for as long as they are up. On a wide screen, where they stand beside, only while the picture leans in. A tap on words that have faded away presses nothing.
- Once, at the first place where somebody stops to read, the windows of each part look out over its name from behind the bar. That is all there is to say that they are there. So it must not be lost: cut short by a scroll, it comes again at the next rest, and it does not wait for a picture that does not come.
- No picture is made for them. A world takes its own (`Stage.portray`), after the first picture of the page is up, and only those in sight are kept alive, one in every frame. So thirty stops cost no more than five. A device that is slow with that shows them still, until they are opened again.
- Windows keep their size with larger letters too: then the names need more room, and the row is one to push.

## 6. Composition

- Phone first, at 390 x 664. Then 390 x 844, 360 x 600, 1440 x 900, 1280 x 640, and a phone on its side.
- Phone: picture above, words below. Wide: words bottom left, hero right of centre and large.
- Derive every position from `env` (`free`, `words`, `lines`, `ask`). No fixed pixels.

## 7. Speed

Target: a whole frame in under 11 ms on a 2019 mid-range phone, at 2 device pixels per CSS pixel.

- At most about 60k vertices and one shadow pass. Build meshes once.
- Draw front to back and skip faces turned away. `Geo` lofts run clockwise, so cull `gl.FRONT`; the stage resets this between pictures.
- Cut shapes out with geometry, not by testing pixels. Shade only the box that needs it.
- Keep bending meshes under about 4k vertices a frame. Allocate nothing per frame where it matters.
- No hardware shadow compare (`sampler2DShadow`): it fails on iOS.
- Few shader programs. On a phone that cannot compile beside the page each one costs the thread that draws at least 12 ms, however short it is, and every sum in it 0.1 ms more. Let one do two jobs and tell it which with a uniform.
- But not one that fills the screen. If it only has the code for a shadow lookup or a `discard`, used or not, it is a third slower.
- Shadow maps have 16 bits. With 24 that phone stands still for 30 to 100 ms before it can use a new one.
- If the picture can be shown before all of its programs are there, name those it needs in `first` and ask `g.has()` for the others: see `earth.ts`.
- What changes in every frame of a fall and is not in the canvas (words, names, marks) has a layer of its own from the start: `will-change`, on dense screens only (`dot.css`). A frame in which the browser paints anything anew comes a whole turn of the screen late on a phone.

## 8. Adding a picture

Every picture has one way in and one way out, and any way in fits any way out. So a new one is joined to all the others the moment it is there, and none of them has to change. It can stand anywhere between the greeting and Say hi. To move it later, move its row.

1. **Decide four things:** the hero, what moves at rest, what the ribbon is, and which round detail is the way out.
2. **Write the words.** First the facts, in `src/content/resume.ts`. Then a row in `src/content/story.ts`: `id`, `chapter`, `short` (its name under its window in the bar: one or two short words), `title`, `text` (a sentence or two) and `entry`, the id of its facts in `resume.ts`. Without `entry` there is no More. That list alone says which stops there are and in which order. The rows of a chapter stand together.
3. **Write the picture:** `worlds/<name>.ts`, a class that extends `World`. Start from the example below. In the small window of the bar stands what is in the middle of its own screen. If that says too little at 54 px, let `detail` name a better part: a point in the scene and how much around it.
4. **Register it** with two rows under the same id: its ground and the two ends of its ribbon in `plan.ts`, its file in `worlds/index.ts`. `outA` is the side the ribbon climbs from, or it lies across the way out. `npx tsc --noEmit` says what is still missing.
5. **Look at it.** `pnpm dev`, then `localhost:3000/#<id>`. `pnpm look <id>` puts all there is to see of it on a few large sheets in `.look/<id>/`: at rest on ten screens, both falls, with every other picture both ways, what moves, and what it costs. In the console, `__dot.hold(4.3, 8)` stands still 30% of the way out of picture 4 with picture 8 in its window, and `__dot.hold(NaN)` lets go. The greeting is picture 0.
6. **Judge it** at rest, in its small window in the bar, through both falls, and in the way out of every other picture, at every size above. Then on a real phone.
7. **Test the page:** `pnpm build && pnpm start`, then `pnpm test`, and once more with `BROWSER=webkit` for Safari.

The bar with its small round window, the scrollbar, the links (`/#<id>`), the loading and the plain page follow by themselves. One thing does not: a line in `public/llms.txt`.

**Never assume a neighbour.** Take `lineIn`, `lineOut` and `into` as they come, in any ink.

**Never hold up a frame.** The constructor asks for the programs and does little else: the driver compiles them while the shapes are worked out. Those are made in `layout()`. If that takes more than a few milliseconds, make it a generator, `*layout()`, with a `yield` every few milliseconds: see `filings.ts`. It may be dropped at any `yield` and begun again for another screen, so whatever belongs together stands between two of them. Loops that run thousands of times go into small functions of their own: in the body of a generator they stay slow.

The modelling kit in `geo.ts`: `loft`, `sq` (rounded boxes and balls), `lathe`, `drum`, `link`, `tube`, `band`, `prism`, `box`, `sheet`, `extrude`. Materials in `engrave.ts`: `MAT.shell`, `mech`, `pale`, `rubber`, `accent`, plus `line()`, `floor()` and `flat()`.

### The shortest complete world

A ball that the ribbon circles and climbs into, with `outA` at about 2.6.

```ts
import { floor, line, MAT, type Packed, type Shadow } from "../engrave";
import { Geo } from "../geo";
import type { Mesh } from "../gl";
import { m4, v3, type V3 } from "../math";
import { World, type Env, type Portal, type View } from "../world";

/** A placeholder: a ball that the line rolls up to and into. The shortest example of how a world is made. */
export class Stub extends World {
  private ball: Mesh | null = null;
  private line: Mesh | null = null;
  private mats!: Packed;
  private key: V3 = v3.norm([-0.45, 0.85, 0.5]);
  private go = 0;

  layout(env: Env) {
    // The same on every screen, so once is enough.
    if (!this.ball) {
      const o = new Geo();
      o.sq([0.5, 0.5, 0.5], 2, 2, 0, 0, (p) => [p[0], p[1] + 0.5, p[2]], 40, 64);
      // The way out: a short barrel let into the front of the ball.
      o.lathe([[0.4, 0.12], [0.5, 0.12, 1], [0.5, 0.096, 1], [0.48, 0.09, 1], [0.48, 0]], m4.T(0, 0.5, 0), 0, 1, 64);
      o.sheet([-6, 0, 6], [12, 0, 0], [0, 0, -12], 0, 2, [1, 1]);
      this.ball = o.mesh(this.g);
    }
    const { free } = env;
    const w = free.x1 - free.x0;
    const h = free.y1 - free.y0;
    this.rest(env, { focus: [0, 0.5, 0], at: [free.x0 + w * 0.54, free.y0 + h * 0.52], px: Math.min(w * 0.5, h * 0.66), yaw: -0.3, pitch: 0.24 });
    this.hole = 0.09;
    this.mats = this.k.pack([MAT.shell, MAT.pale, floor(this.bg), line(this.lineIn, this.lineOut)]);
    // The line comes in on the side the route says, circles the ball, and turns over as it climbs to the way out.
    const up: V3 = [0, 1, 0];
    const o = new Geo();
    const s = Math.cos(this.inA) < 0 ? 1 : -1;
    this.lay(
      o,
      [
        { p: [-1.7 * s, 0.12, 0.6], w: 0.09, up },
        { p: [-1.1 * s, 0.01, -0.35], w: 0.09, up },
        { p: [0, 0.01, -0.95], w: 0.09, up },
        { p: [0.95 * s, 0.01, -0.2], w: 0.09, up },
        { p: [0.72 * s, 0.05, 0.75], w: 0.07, up: [0.5 * s, 0.8, 0.3] },
        { p: [0.3 * s, 0.3, 1.0], w: 0.03, up: [1 * s, 0, 0] },
      ],
      0,
      3,
      { smooth: 30 },
    );
    this.g.free(this.line);
    this.line = o.mesh(this.g);
  }

  update(_t: number, dt: number) {
    this.go -= dt * 0.12;
  }
  shade(s: Shadow) {
    this.k.shade(s, [{ m: this.ball!, bones: this.k.ids }], this.key, [0, 0.4, 0], 1.4);
  }
  portal(): Portal {
    const M = m4.all(this.St, m4.T(0, 0.5, 0.506), m4.S(this.hole));
    return { p: [M[12], M[13], M[14]], r: this.hole, M };
  }
  draw(v: View) {
    const o = { ...this.scene(v), bones: this.k.ids, key: this.key, mats: this.mats, pitch: this.g.pitch(3.4), shadow: v.shadow, flow: this.go };
    this.k.solid(this.ball!, o);
    this.k.halo(this.line!, o, 1.5 * this.g.dpr, this.bg);
    this.k.solid(this.line!, o);
  }
}
```

`piano.ts` is the best full example to read next.

## 9. The first second

- The first words are in the page itself and wait for no script: they are there with the first paint (`data-opens`, in `layout.tsx` and `dot.css`).
- A few lines of script beside them write the greeting before anything else has loaded (`Pen.tsx`), and the picture then comes up behind it in the very same place. Both get that place from `greeting.ts`. The pen writes on the canvas of the scene, through WebGL: a second canvas as large as the screen would keep a phone's graphics thread busy for as long as it writes.
- The scene is a bundle of its own that does not wait for React: `boot.ts`, built by `scripts/dot.mjs`. It holds the engine and the first picture, nothing else. It has the line to itself: React's files are asked for once it is on its way, or at once when somebody taps Ask. `scripts/line.mjs` sees to that after the build.
- Every other picture is a file of its own. It is fetched when its turn comes, the nearest first and one that somebody asks for at once. So the page starts as fast with fifty pictures as with five.
- Each is then worked out between the frames and tried out in one that nobody sees, the nearest first, as long as nothing moves. So no fall ever has to wait.
- New words on the first screen? Run `scripts/first-font.py`: their letters travel inside the page.
