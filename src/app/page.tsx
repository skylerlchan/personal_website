import type { Metadata, Viewport } from "next";
import Home from "@/sections/home";

/** One address for the page, however somebody got here. */
export const metadata: Metadata = { alternates: { canonical: "/" } };

/** The browser's own bars take the ground of the first picture from the start. */
export const viewport: Viewport = { themeColor: "#100e0d" };

export default function Page() {
  return <Home />;
}
