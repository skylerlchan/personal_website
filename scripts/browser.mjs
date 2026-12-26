import { chromium, webkit } from "playwright-core";

/** Where the site runs. */
export const SITE = (process.env.SITE ?? "http://localhost:3000").replace(/\/$/, "");
/** BROWSER=webkit: as in Safari. Once before: npx playwright-core install webkit. */
export const safari = process.env.BROWSER === "webkit";

/** A headless browser that draws with the real graphics chip. */
export const launch = () =>
  safari
    ? webkit.launch({ executablePath: process.env.WEBKIT })
    : chromium.launch({ args: ["--enable-gpu", "--ignore-gpu-blocklist", ...(process.platform === "darwin" ? ["--use-angle=metal"] : [])] });
