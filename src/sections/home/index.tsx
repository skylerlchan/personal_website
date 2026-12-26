import { readFileSync } from "node:fs";
import { join } from "node:path";
import Pen from "@/components/dot/Pen";
import Site from "@/components/dot/Site";

/** What scripts/dot.mjs has made: the scene, what it is made of, and the files of each picture. In development the page brings the scene itself. */
type Files = { entry: string; parts: string[]; pictures: Record<string, string[]> };
const files = (): Files | null => (process.env.NODE_ENV === "production" ? JSON.parse(readFileSync(join(process.cwd(), "public/dot/manifest.json"), "utf8")) : null);

/**
 * The front page: one fall through everything he has built. Each thing lies
 * inside the dot of the one before, and the first dot is the one on the i of
 * "hi, I'm Skyler".
 */
export default function Home() {
  const scene = files();
  return (
    <>
      {/* First in line for everything the page loads. Not by modulepreload: Safari never asks again for one that has failed, not even when the page is loaded anew. */}
      {scene && [scene.entry, ...scene.parts].map((url) => <script key={url} type="module" async src={url} />)}
      <Site />
      <Pen files={scene?.pictures} />
    </>
  );
}
