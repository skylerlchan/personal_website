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
- **One flat ground per picture.** Two pictures in a row never share a ground.
- **Orange is precious** on ink and cream: the ribbon and at most one other thing.
- **Bold.** Big black masses, bright lit faces, strong outlines. Never thin, quiet line art.
- **One hero.** Recognisable in one second, even as a thumbnail. Real proportions and the telling details of the real object, few supporting parts, plenty of empty ground.
- **Light from the upper left**, `key` about `[-0.45, 0.85, 0.5]`. Cast shadows make things sit.
- **No** logos, photos, cards, tiles, fake interface text, or numbers that are not facts.

## 2. Motion

- **Alive at rest.** Something physical is always happening, with weight and real timing, looping without a seam.
- **It builds itself as you arrive**, along the ribbon: things rise, unfold and roll in. `arrive` runs 0 to 1; we pass the window at about 0.5.
- **It lets go as you leave.** `leave` runs 0 to 1. The way out holds still and faces you.
- **Scrubbed by the scroll.** Everything must be right at any position, forwards and backwards.
- **Slow turns only.** Keep the camera's turn between two pictures under 0.7 radians. Nothing flashes.
- With reduced motion there are no falls, only a short fade between still pictures.

## 3. The ribbon

One line, the same one in every picture. It is never decoration: it is a road, a kerb, a rope, a string.

- It comes in over the rim of the window at angle `inA` and ends on the rim of the way out at `outA`. `lay()` does both ends.
- It takes the one ink that neither ground uses, so it turns over on the way to change colour.
- About 8 to 40 px wide where it matters, tapering to the way out.

## 4. The way out

- A round detail that belongs to the hero: an eye, a lamp, a coin, a ball.
- 17 to 34 px in radius on a phone, 26 to 50 on a desktop, with a clear rim. Nothing in front of it.
- The next picture is alive inside it, small, before you fall in.

## 5. Words

- Geist. Title 650 weight, tight spacing (`-0.045em`). Text 470.
- A name and one or two short sentences. The rest is behind "More".
- Level, large and still. They never ride, tilt or crop, and nothing passes behind them.
- Sentence case. No small spaced capitals.
- Anything floating over the picture keeps a thin rim in the colour of the ground.

## 6. Composition

- Phone first, at 390 x 664. Then 390 x 844, 360 x 600, 1440 x 900, 1280 x 640, and a phone on its side.
- Phone: picture above, words below. Wide: words bottom left, hero right of centre and large.
- Derive every position from `env` (`free`, `words`, `lines`, `ask`). No fixed pixels.

## 7. Speed

Target: a whole frame in under 11 ms on a 2019 mid-range phone, at 2 device pixels per CSS pixel.

- At most about 60k vertices and one shadow pass. Build meshes once, in the constructor or `layout()`.
- Draw front to back and skip faces turned away. `Geo` lofts run clockwise, so cull `gl.FRONT`; the stage resets this between pictures.
- Cut shapes out with geometry, not by testing pixels. Shade only the box that needs it.
- Keep bending meshes under about 4k vertices a frame. Allocate nothing per frame where it matters.
- No hardware shadow compare (`sampler2DShadow`): it fails on iOS.

## 8. Adding a picture

1. **Decide four things:** the hero, what moves at rest, what the ribbon is, and which round detail is the way out.
2. **Write the world:** `worlds/<name>.ts`, a class that extends `World`. Start from the example below.
3. **Register it:** a row in `plan.ts` (id, ground, `inA`, `outA`), the class in `worlds/index.ts`, and the words in `src/content/story.ts`, all with the same id and in the same order. The full story goes in `src/content/resume.ts`.
4. **Check the neighbours.** Their ribbon inks and the turn between them follow from the row above and below.
5. **Judge it** at rest and through both falls, at every size above. Then on a real phone.

The modelling kit in `geo.ts`: `loft`, `sq` (rounded boxes and balls), `lathe`, `drum`, `link`, `tube`, `band`, `prism`, `box`, `sheet`, `extrude`. Materials in `engrave.ts`: `MAT.shell`, `mech`, `pale`, `rubber`, `accent`, plus `line()`, `floor()` and `flat()`.

### The shortest complete world

A ball that the ribbon circles and climbs into.

```ts
import { floor, line, MAT, type Kit, type Packed, type Shadow } from "../engrave";
import { Geo } from "../geo";
import type { Gfx, Mesh } from "../gl";
import { m4, v3, type V3 } from "../math";
import { World, type Env, type Portal, type View } from "../world";

/** A placeholder: a ball that the line rolls up to and into. The shortest example of how a world is made. */
export class Stub extends World {
  readonly id = "stub";
  private ball: Mesh;
  private line: Mesh | null = null;
  private mats!: Packed;
  private key: V3 = v3.norm([-0.45, 0.85, 0.5]);
  private go = 0;

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    const o = new Geo();
    o.sq([0.5, 0.5, 0.5], 2, 2, 0, 0, (p) => [p[0], p[1] + 0.5, p[2]], 40, 64);
    // The way out: a short barrel let into the front of the ball.
    o.lathe([[0.4, 0.2], [0.5, 0.2, 1], [0.5, 0.16, 1], [0.47, 0.15, 1], [0.47, 0]], m4.T(0, 0.5, 0), 0, 1, 64);
    o.sheet([-6, 0, 6], [12, 0, 0], [0, 0, -12], 0, 2, [1, 1]);
    this.ball = o.mesh(g);
  }

  layout(env: Env) {
    const { free } = env;
    const w = free.x1 - free.x0;
    const h = free.y1 - free.y0;
    this.rest(env, { focus: [0, 0.5, 0], at: [free.x0 + w * 0.54, free.y0 + h * 0.52], px: Math.min(w * 0.5, h * 0.66), yaw: -0.3, pitch: 0.24 });
    this.hole = 0.15;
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
    this.k.shade(s, [{ m: this.ball, bones: this.k.ids }], this.key, [0, 0.4, 0], 1.4);
  }
  portal(): Portal {
    const M = m4.all(this.St, m4.T(0, 0.5, 0.506), m4.S(this.hole));
    return { p: [M[12], M[13], M[14]], r: this.hole, M };
  }
  draw(v: View) {
    const o = { ...this.scene(v), bones: this.k.ids, key: this.key, mats: this.mats, pitch: this.g.pitch(3.4), shadow: v.shadow, flow: this.go };
    this.k.solid(this.ball, o);
    this.k.halo(this.line!, o, 1.5 * this.g.dpr, this.bg);
    this.k.solid(this.line!, o);
  }
}
```

`dog.ts` is the best full example to read next.
