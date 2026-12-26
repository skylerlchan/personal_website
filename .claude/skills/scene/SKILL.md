---
name: scene
description: Adds a scene to the front page of skyler-chan.com (the endless zoom), or changes, moves, renames or removes one. Use when Skyler says "/scene X", "add X to my website", "new scene", "make a scene for X", "move X before Y" or "take X off the site".
---

# A scene on the front page

The page is one endless zoom. Every experience is a scene of its own: a bold woodcut that moves, with one round way in and one round way out. Any way in fits any way out, so a new scene is joined to all the others by itself.

Read all of `docs/STYLE.md` first. It is the law, and its section 8 is the recipe.

## Move, rename, remove

The rows of `src/content/story.ts` are the stops, in order. Move a row and the scene has moved everywhere. To remove one, take its rows out of `story.ts`, `plan.ts` and `worlds/index.ts`; leave its file in `worlds/` unless Skyler says delete.

## Add

1. **Facts.** They are in `src/content/resume.ts` and `src/content/context.ts`. Ask Skyler only for what is missing, all in one message. No number and no claim that he has not given.
2. **Words.** A name and one or two short sentences, in his voice. The longer story goes behind More, in `resume.ts`. One line about it goes into `public/llms.txt`.
3. **Three ideas**, four lines each: the hero, what moves, what the ribbon is, which round detail is the way out. Take the one that a stranger recognises in one second, that tells something about him, and that looks like no scene there is. Real things need real proportions: look at photos first.
4. **Draw it** in `src/components/dot/worlds/<name>.ts`. With agents at hand, let two or three draw it from different points of view, each in its own copy of the project, and choose by eye.
5. **Look at it.** `pnpm look <id>`, and read every sheet as an image. Fix the three worst things. Do that twice more, then look at crops at full size.
6. **Fit it in.** Right at any scroll position, on every screen, next to any neighbour in any ink, and no dearer than the others in the cost table.
7. **Test the page.** `npx tsc --noEmit`, `npx eslint src/components/dot`, `pnpm build && pnpm start`, `pnpm test`, and `BROWSER=webkit pnpm test`.
8. **Show him.** On his phone, in the same Wi-Fi: `CHAT_ALLOWED_HOSTS=<address of this Mac> pnpm start`, then `http://<address>:3000/#<id>`.

Nothing goes live before he says "publish".
