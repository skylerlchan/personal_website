import type { Viewport } from "next";
import Home from "@/sections/home";

/** The browser's own bars take the ground of the first picture from the start. */
export const viewport: Viewport = { themeColor: "#100e0d" };

export default function Page() {
  return <Home />;
}
