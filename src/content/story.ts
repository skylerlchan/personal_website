import type { EntryId } from "./resume";

/** Words that must not be split over two lines are joined with this. */
const _ = "\u00a0";

/** The three parts of the page, in order. */
export const CHAPTERS = ["Work", "Projects", "Fun"] as const;

export type Story = {
  /** Also its #anchor on the page, and its name in components/dot: plan.ts and worlds/index.ts. */
  id: string;
  chapter?: (typeof CHAPTERS)[number];
  /** Its name under its window in the bar: one or two short words. */
  short: string;
  title: string;
  text?: string;
  /** A second, quieter line. */
  small?: string;
  /** The resume entry behind "More". */
  entry?: EntryId;
};

/**
 * The home page, stop by stop. This list alone says which stops there are and
 * in which order: move one here and it has moved everywhere. A new one needs a
 * picture, and until it has one the type checker says what is missing.
 *
 * Few words: a name and one or two short sentences. The full story of each
 * stop is its entry in resume.ts, one tap away behind "More". Every sentence
 * retells a fact from there (education is in context.ts). Change a fact there
 * first, then here.
 */
const PAGE = [
  {
    // A pen writes this title (worlds/data.ts): changed here, it is only heard, not seen.
    id: "intro",
    short: "Hi",
    title: "hi, I'm Skyler",
    text: "I build robots, trading systems and AI software.",
    small: "Operations research and financial engineering at Princeton.",
  },
  {
    id: "multiplier",
    chapter: "Work",
    short: "Multiplier",
    title: "Multiplier",
    text: `I was a member of technical staff at a Y${_}Combinator startup. AI for hedge fund analysts, from zero to $208K${_}ARR.`,
    entry: "multiplier",
  },
  {
    id: "hmei",
    chapter: "Work",
    short: "Solar",
    title: "Solar geoengineering",
    text: `What would dimming the sun do to rainfall? I studied it in 15${_}climate${_}models.`,
    entry: "hmei",
  },
  {
    id: "exahuman",
    chapter: "Projects",
    short: "Exahuman",
    title: "Exahuman",
    text: `Drive a robot with your own hands, and feel what it touches. We${_}are building the exoskeletons for${_}it.`,
    entry: "exahuman",
  },
  {
    id: "hoverloon",
    chapter: "Projects",
    short: "Hoverloon",
    title: "Hoverloon",
    text: "Half blimp, half drone. Its lift could carry 19x the drone's own payload. Regulation and physics won.",
    entry: "hoverloon",
  },
  {
    id: "carry",
    chapter: "Projects",
    short: "BTC carry",
    title: "BTC funding carry",
    text: `Long bitcoin, short its perpetual future, collect the funding. Backtested at 16.0% a${_}year, Sharpe${_}6.1.`,
    entry: "carry",
  },
  {
    id: "lastcurb",
    chapter: "Projects",
    short: "LastCurb",
    title: "LastCurb",
    text: `I pulled from 100+ NYC traffic cameras every 2${_}seconds to find parking. In Manhattan it now takes me 5${_}minutes.`,
    entry: "lastcurb",
  },
  {
    id: "betaflow",
    chapter: "Projects",
    short: "Beta Flow",
    title: "Beta Flow",
    text: `A full web browser in the VS${_}Code sidebar. Open source.`,
    entry: "betaflow",
  },
  {
    id: "piano",
    chapter: "Fun",
    short: "Piano",
    title: "Piano",
    text: "14 years in, now with the Princeton Pianists Ensemble. As a kid, competitions were how I saw the world.",
    entry: "piano",
  },
  {
    id: "bristol",
    chapter: "Fun",
    short: "Bristol",
    title: "Bristol",
    text: `Two years in the${_}UK as a missionary: Bristol, Exeter, Southampton, Wales. I${_}ate a${_}lot of Sunday${_}roasts.`,
    entry: "bristol",
  },
  {
    id: "squash",
    chapter: "Fun",
    short: "Squash",
    title: "Squash",
    text: "Two years in, with the club at Princeton.",
  },
  {
    // Set by hand in Dot.tsx: the dot of its i is the way out.
    id: "contact",
    short: "Say hi",
    title: "Say hi",
  },
] as const satisfies readonly (Story & ({ id: "intro" | "contact" } | { chapter: string }))[];

export type Id = (typeof PAGE)[number]["id"];
export const STORY: readonly (Story & { id: Id })[] = PAGE;
