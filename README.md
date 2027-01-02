# skyler-chan.com

One endless zoom through what Skyler Chan has built. Every picture hides in a small round detail of the one before it, one ribbon runs through all of them, and any picture can open onto any other.

Everything is drawn in code, in three inks. No images, no 3D files, no animation library.

```bash
pnpm install
pnpm dev      # http://localhost:3000
pnpm build    # the scene (scripts/dot.mjs), Next.js, the order of what the page asks for (scripts/line.mjs)
pnpm test     # the page as visitors use it, against a build that is running
pnpm look piano   # everything there is to see of one picture, on a few large sheets
```

## Where things are

| | |
|---|---|
| `src/content/story.ts` | The stops of the page, in order: a name and a sentence or two each |
| `src/content/resume.ts` | The facts behind them. The page and the chat read from here |
| `src/components/dot/` | The pictures (`worlds/`, one file each) and what moves them |
| `src/app/api/chat/`, `src/lib/guard.ts` | The chat, and what keeps it from becoming someone else's free API |
| `src/components/AskDrawer.tsx`, `src/components/ask/` | What the chat looks like |
| `src/app/asks/` | A private log of what people ask |
| `src/lib/seen.ts` | What visitors look at, tap and ask the chat, sent to PostHog. `/?me` leaves your own browser out |
| `docs/STYLE.md` | How it all looks and moves, and how to make more of it |
| `tests/` | What must go on working, whichever pictures there are |

## Adding a picture

A file in `worlds/`, and one row each in `story.ts`, `plan.ts` and `worlds/index.ts`. The type checker says what is still missing.

It is then joined to every other picture, has its small window in the bar, and is linkable as `/#<id>`. It can stand anywhere between the greeting and Say hi. Step by step: section 8 of [docs/STYLE.md](docs/STYLE.md).

## Why it opens fast

- The first screen is complete in the HTML: words, styles, the letters they need, and a few lines of script that write the greeting by hand, on the canvas that the scene takes over.
- The scene is a small bundle of its own that does not wait for React. React's files are asked for behind it.
- The first picture needs two small shader programs. All others are handed to the graphics card a piece at a time while the pen writes or nothing moves.
- Every picture is a separate file. It is fetched when its turn comes and made ready a little at a time, so fifty pictures would open as fast as five.
- Without WebGL or JavaScript the same words are a plain page.

## The chat

It uses whichever key is set, the free one first: `GEMINI_API_KEY`, or `OPENAI_API_KEY` with `OPENAI_BASE_URL` for any compatible service, or `ANTHROPIC_API_KEY`. `CHAT_PROVIDER=anthropic` forces the last one. With no key, or when the model fails, it answers plain questions from `resume.ts` by itself.

| Variable | |
|---|---|
| `CHAT_DISABLED=1` | Switches it off |
| `CHAT_BLOCKED_IPS` | Addresses it does not answer, separated by commas |
| `CHAT_ALLOWED_HOSTS` | Other sites that may use it |
| `ASKS_KEY` | Opens the log at `/asks` |

## Publishing

Push to `main`. Vercel builds it and puts it online.
