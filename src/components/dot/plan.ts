import { CREAM, INK, ORANGE } from "./engrave";
import type { RGB } from "./math";

/**
 * The route: every world's ground, and where the line crosses its two
 * windows (radians, y up). Two grounds in a row are never the same, and the
 * camera turns by next.inA - outA on the way between them, so keep that
 * under 0.7 or stomachs notice.
 */
export type Leg = { id: string; bg: RGB; inA: number; outA: number };
export const PLAN: Leg[] = [
  { id: "intro", bg: INK, inA: 2.75, outA: Math.PI / 2 },
  { id: "exahuman", bg: ORANGE, inA: 0.95, outA: 2.2 },
  { id: "lastcurb", bg: CREAM, inA: 2.35, outA: 1.2 },
  { id: "multiplier", bg: INK, inA: 0.7, outA: 2.4 },
  { id: "carry", bg: ORANGE, inA: 2.6, outA: 0.3 },
  { id: "hmei", bg: INK, inA: 0.1, outA: 2.4 },
  { id: "hoverloon", bg: CREAM, inA: 2.45, outA: 0.8 },
  { id: "betaflow", bg: INK, inA: 0.6, outA: 2.6 },
  { id: "piano", bg: ORANGE, inA: 3.1, outA: 0.8 },
  { id: "squash", bg: INK, inA: 0.3, outA: 2.05 },
  { id: "contact", bg: CREAM, inA: 2.5, outA: 2.2 },
];
export const leg = (id: string): Leg => {
  const l = PLAN.find((p) => p.id === id);
  if (!l) throw new Error(`No stop called ${id}`);
  return l;
};
