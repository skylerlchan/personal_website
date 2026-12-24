/** Words that must not be split over two lines are joined with this. */
const _ = "\u00a0";

/**
 * The home page, stop by stop. Few words: a name and one or two short
 * sentences. The full story of each stop is its entry in resume.ts, one tap
 * away behind "More".
 *
 * Every sentence retells a fact in resume.ts (education is in context.ts).
 * Change a fact there first, then here.
 */
export type Story = {
  /** Same ids as the route in components/dot/plan.ts, in the same order. Also the page's #anchors. */
  id: string;
  /** Name in the index. */
  short: string;
  title: string;
  text?: string;
  /** A second, quieter line. */
  small?: string;
  /** The resume entry behind "More". */
  entry?: string;
};

export const STORY: Story[] = [
  {
    id: "intro",
    short: "Hi",
    title: "hi, I'm Skyler",
    text: "I build robots, trading systems and AI software.",
    small: "Operations research at Princeton.",
  },
  {
    id: "exahuman",
    short: "Exahuman",
    title: "Exahuman",
    text: `I founded a robot teleoperation lab. We want a robotic dog to deliver the last 50${_}feet.`,
    entry: "exahuman",
  },
  {
    id: "lastcurb",
    short: "LastCurb",
    title: "LastCurb",
    text: `I pulled from 100+ NYC traffic cameras every 2${_}seconds to find parking. In Manhattan it now takes me 5${_}minutes.`,
    entry: "lastcurb",
  },
  {
    id: "multiplier",
    short: "Multiplier",
    title: "Multiplier",
    text: `I was a founding engineer at a Y${_}Combinator startup. AI for hedge fund analysts, from zero to $208K${_}ARR.`,
    entry: "multiplier",
  },
  {
    id: "carry",
    short: "BTC funding carry",
    title: "BTC funding carry",
    text: `Long bitcoin, short its perpetual future, collect the funding. Backtested at 16.0% a${_}year, Sharpe${_}6.1.`,
    entry: "carry",
  },
  {
    id: "hmei",
    short: "Solar geoengineering",
    title: "Solar geoengineering",
    text: `What would dimming the sun do to rainfall? I studied it in 15${_}climate${_}models.`,
    entry: "hmei",
  },
  {
    id: "hoverloon",
    short: "Hoverloon",
    title: "Hoverloon",
    text: "Half blimp, half drone. Buoyant lift could carry 19x the drone's own payload.",
    entry: "hoverloon",
  },
  {
    id: "betaflow",
    short: "Beta Flow",
    title: "Beta Flow",
    text: `A full web browser in the VS${_}Code sidebar. Open source.`,
    entry: "betaflow",
  },
  {
    id: "piano",
    short: "Piano",
    title: "Piano",
    text: "Classical, with the Princeton Pianists Ensemble. Ravel, Liszt, Bach, Debussy, Hiromi.",
    entry: "piano",
  },
  {
    id: "squash",
    short: "Squash",
    title: "Squash",
    text: "Club squash at Princeton.",
  },
  {
    id: "contact",
    short: "Say hi",
    title: "Say hi",
  },
];
