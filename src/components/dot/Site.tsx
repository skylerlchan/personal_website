"use client";

import { STORY } from "@/content/story";
import Dot from "./Dot";
import { ROUTE } from "./worlds";

export default function Site() {
  return <Dot stops={ROUTE} story={STORY} />;
}
