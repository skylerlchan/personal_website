import { CREAM, INK, ORANGE } from "./inks";
import type { RGB } from "./math";
import { STORY, type Id } from "@/content/story";

/**
 * Every picture's ground, and where the line crosses its two windows, the way
 * in and the way out (radians, y up).
 *
 * That is all there is to say about how it joins the others. A picture has one
 * way in and one way out, and any way in fits any way out: the moment it is
 * here it is joined to every other one on the page, and it can stand anywhere
 * between the greeting and Say hi.
 *
 * It is at its best where the line runs on through the window from the picture
 * before it and into the one after it. The camera turns by next.inA - outA for
 * that, so keep the two within 0.7 of each other; farther apart a loop of the
 * line is laid around the window instead. The line takes the ink that neither
 * ground uses, or the one `line` asks for.
 */
export type Leg = { id: Id; bg: RGB; inA: number; outA: number; line?: RGB };
const LEGS: Record<Id, Omit<Leg, "id">> = {
  intro: { bg: INK, inA: 2.75, outA: 0.75 },
  multiplier: { bg: ORANGE, inA: 0.7, outA: 1.4 },
  hmei: { bg: INK, inA: 0.8, outA: 1.3 },
  exahuman: { bg: ORANGE, inA: 0.95, outA: 3.3 },
  hoverloon: { bg: CREAM, inA: 2.7, outA: 1.95, line: CREAM }, // a rope of ink that turns into a cream tape inside the fan
  carry: { bg: ORANGE, inA: 2.6, outA: 1.75 },
  lastcurb: { bg: CREAM, inA: 2.35, outA: 1.2 },
  betaflow: { bg: INK, inA: 0.6, outA: 2.6 },
  piano: { bg: ORANGE, inA: 3.1, outA: 0.8 },
  bristol: { bg: CREAM, inA: 0.9, outA: -0.35 },
  squash: { bg: INK, inA: 0.3, outA: 2.05 },
  contact: { bg: CREAM, inA: 2.5, outA: 2.2 },
};
/** The route: all of them, in the order of the page. */
export const PLAN: Leg[] = STORY.map(({ id }) => ({ id, ...LEGS[id] }));
