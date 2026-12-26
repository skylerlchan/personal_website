import { CHAPTERS, type STORY } from "@/content/story";

type Row = (typeof STORY)[number];

/** The tabs: every chapter that has a stop, and the page to say hi. */
export const partsOf = (story: typeof STORY) => {
  const part = (name: string, has: (s: Row) => boolean) => ({ name, stops: story.flatMap((s, i) => (has(s) ? [i] : [])) });
  return [...CHAPTERS.map((c) => part(c, (s) => s.chapter === c)), part("Contact", (s) => s.id === "contact")].filter((p) => p.stops.length);
};
