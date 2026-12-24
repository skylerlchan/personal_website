import type { Stop } from "../journey";
import type { Factory } from "../world";
import { PLAN } from "../plan";
import { Airship } from "./airship";
import { Carry } from "./carry";
import { Curb } from "./curb";
import { Dog } from "./dog";
import { Earth } from "./earth";
import { Editor } from "./editor";
import { Filings } from "./filings";
import { Hello } from "./hello";
import { Page } from "./page";
import { Piano } from "./piano";
import { Squash } from "./squash";

const MAKE: Record<string, Factory> = {
  intro: Hello,
  exahuman: Dog,
  lastcurb: Curb,
  multiplier: Filings,
  carry: Carry,
  hmei: Earth,
  hoverloon: Airship,
  betaflow: Editor,
  piano: Piano,
  squash: Squash,
  contact: Page,
};

/** Everything the page falls through, in order. */
export const ROUTE: Stop[] = PLAN.map((p) => ({ ...p, make: MAKE[p.id] }));
