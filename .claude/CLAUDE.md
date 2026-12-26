# CLAUDE.md

`README.md` says where things are. `docs/STYLE.md` says how the page looks and moves: read it before touching anything one can see.

- A new, changed, moved or removed scene on the front page: use the `scene` skill.
- Facts come from `src/content/resume.ts` and `src/content/context.ts`. Never invent one.
- Judge everything on a phone first, 390 x 664.
- After a change to the front page: `pnpm build && pnpm start`, then `pnpm test`, and `BROWSER=webkit pnpm test` for Safari.
- Nothing goes live before Skyler says "publish".
