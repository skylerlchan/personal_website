import type { RGB } from "./math";

/** Three inks. Every world is printed with these and nothing else. */
export const INK: RGB = [0.062, 0.055, 0.051];
export const CREAM: RGB = [0.957, 0.937, 0.902];
export const ORANGE: RGB = [0.91, 0.329, 0.169];
/** The name of the ground a page is told about, and its colour in CSS. */
export const ground = (c: RGB) => (c === INK ? "ink" : c === CREAM ? "cream" : "orange");
export const hex = (c: RGB) => "#" + c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
