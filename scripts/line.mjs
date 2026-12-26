/**
 * Two things in the front page hold up what matters more, and Next has no
 * setting for either. So this runs after `next build` and changes them:
 *
 *   The tags of React's files become a list. layout.tsx asks for them once
 *   the scene is on its way: until then that has the line to itself.
 *
 *   The letters of the first words are handed over by a line of script. Out
 *   of a stylesheet they come a moment too late for the first picture, and
 *   it would have no words in it.
 *
 * If anything in the page is not as expected, after an update of Next for
 * example, it is left as it was: just as right, only slower. The tests notice.
 */
import { readFileSync, writeFileSync } from "node:fs";

const PAGE = ".next/server/app/index.html";
try {
  let html = readFileSync(PAGE, "utf8");
  if (html.includes("__late([")) {
    console.log("The front page has been changed already.");
    process.exit();
  }
  /** Puts something else in the place of what is there exactly once. */
  const swap = (what, to) => {
    const all = [...html.matchAll(what)];
    if (all.length !== 1) throw new Error(`${all.length} times ${what}`);
    html = html.replace(all[0][0], () => to(...all[0]));
  };

  const files = [];
  // The one that starts React has a preload of its own.
  let start;
  swap(/<link rel="preload" as="script"[^>]* href="([^"]*)"\/>/g, (_, src) => ((start = src), ""));
  html = html.replace(/<script src="(\/_next\/[^"]*)"(?: id="_R_")? async=""><\/script>/g, (_, src) => (files.push(src), ""));
  if (files.length < 5 || !files.includes(start)) throw new Error(`${files.length} files of React`);
  // It comes last in the list: layout.tsx waits for the others first.
  files.push(...files.splice(files.indexOf(start), 1));
  swap(/<\/body>/g, (end) => `<script>__late(${JSON.stringify(files)})</script>${end}`);

  let letters;
  swap(/@font-face\{font-family:Geist First;font-weight:([\d ]+);src:url\(data:font\/woff2;base64,([^)]+)\)format\("woff2"\)[^}]*\}/g, (_, weight, data) => {
    letters = `<script>document.fonts.add(new FontFace("Geist First",Uint8Array.from(atob("${data}"),c=>c.charCodeAt()),{weight:"${weight}"}))</script>`;
    return "";
  });
  swap(/<style data-precedence/g, (style) => letters + style);

  // Into the same file, not a new one in its place: Vercel may have given it a second name already.
  writeFileSync(PAGE, html);
  console.log(`The front page asks for ${files.length} files of React behind the scene.`);
} catch (e) {
  console.warn(`The front page stays as Next wrote it, and is slower for it: ${e.message}`);
}
