/**
 * The scene of the front page as a bundle of its own, so that it can start
 * before React is there: public/dot/*.js, and in manifest.json beside them
 * what the page asks for first (see src/sections/home). Runs before
 * `next build`. In development the page brings the scene itself.
 */
import { build } from "esbuild";
import { readFileSync, rmSync, writeFileSync } from "node:fs";

const OUT = "public/dot";
const BOOT = "src/components/dot/boot.ts";
const WORLDS = "src/components/dot/worlds";
rmSync(OUT, { recursive: true, force: true });
const { metafile } = await build({
  entryPoints: [BOOT],
  outdir: OUT,
  entryNames: "[name]-[hash]",
  chunkNames: "[name]-[hash]",
  bundle: true,
  splitting: true,
  format: "esm",
  minify: true,
  // The browsers Next itself builds for.
  target: ["chrome111", "edge111", "firefox111", "safari16.4"],
  metafile: true,
  logLevel: "warning",
});

const url = (file) => file.replace(/^public/, "");
const files = Object.entries(metafile.outputs);
/** The file a module has become, and those it cannot run without. */
const all = (module) => {
  const [file, { imports }] = files.find(([, f]) => f.entryPoint === module);
  return [file, ...imports.filter((i) => i.kind === "import-statement").map((i) => i.path)].map(url);
};
// What the entry imports is asked for at the same time. The pictures beyond the first screen are not: each is a file of its own that comes when it is its turn. But a page that opens at one of them asks for that at once (Pen.tsx).
const [entry, ...parts] = all(BOOT);
const rows = [...readFileSync(`${WORLDS}/index.ts`, "utf8").matchAll(/^ +(\w+): .*import\("\.\/(\w+)"\)/gm)];
const pictures = Object.fromEntries(rows.map(([, id, name]) => [id, all(`${WORLDS}/${name}.ts`).filter((f) => !parts.includes(f))]));
writeFileSync(`${OUT}/manifest.json`, JSON.stringify({ entry, parts, pictures }));
console.log(files.map(([file, f]) => `${url(file)}  ${(f.bytes / 1024).toFixed(0)} KB`).join("\n"));
