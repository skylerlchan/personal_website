"use client";

import { STORY } from "@/content/story";
import Dot from "./Dot";
import { PLAN } from "./plan";

export default function Site() {
  return <Dot stops={PLAN} story={STORY} />;
}
