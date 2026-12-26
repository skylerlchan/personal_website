import type { Stop } from "../journey";
import type { Factory } from "../world";
import { PLAN } from "../plan";
import type { Id } from "@/content/story";
import { Hello } from "./hello";

/**
 * The picture at every stop. Each is a file of its own that is fetched when
 * its turn comes, so the first screen loads as fast with fifty of them as with
 * five. Only the greeting is there from the start.
 */
const WORLDS: Record<Exclude<Id, "intro">, () => Promise<Factory>> = {
  multiplier: () => import("./filings").then((m) => m.Filings),
  hmei: () => import("./earth").then((m) => m.Earth),
  exahuman: () => import("./hands").then((m) => m.Hands),
  hoverloon: () => import("./airship").then((m) => m.Airship),
  carry: () => import("./carry").then((m) => m.Carry),
  lastcurb: () => import("./curb").then((m) => m.Curb),
  betaflow: () => import("./editor").then((m) => m.Editor),
  piano: () => import("./piano").then((m) => m.Piano),
  bristol: () => import("./bristol").then((m) => m.Bristol),
  squash: () => import("./squash").then((m) => m.Squash),
  contact: () => import("./page").then((m) => m.Page),
};

/** Everything the page falls through, in order. */
export const ROUTE: Stop[] = PLAN.map(({ id, ...leg }) => (id === "intro" ? { id, ...leg, make: Hello } : { id, ...leg, load: WORLDS[id] }));
