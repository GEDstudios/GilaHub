# Working on Gila Hub

A shared to-do app for two people. Local-first, end-to-end encrypted, installed as a web app.
Read [docs/04-FEATURES.md](docs/04-FEATURES.md) first: it lists what the app does. **Never remove
a feature while tidying**; ask the owner.

## Commands

```bash
npm run dev          # app on :5173 (no relay)
npm run dev:worker   # relay on :8787
npm test             # unit tests (also the rules below)
npm run typecheck
npm run e2e          # builds, starts the relay, two paired browsers; ~4 min
npm run icons        # public/icons (app icon, each notification kind's status-bar mark)
npm run glyphs       # src/app/ui/icons.gen.ts from scripts/build-glyphs.mjs
npm run mcp:build    # Claude's connector, mcp/dist/gila-mcp.mjs (docs/09-CLAUDE.md)
npm run backup:pull  # the off-site copy: pull / check / restore / open (docs/08-BACKUP.md)
```

Pushing to `main` deploys (`.github/workflows/deploy.yml`). Run unit tests, typecheck and e2e first.

## Where things are

| Path | What |
|---|---|
| `src/core/` | Store (per-field last-writer-wins, HLC clocks), sync client, crypto, session. `hub/` is the domain: one file per subject, methods added to `Hub`. |
| `src/smart/` | Parsing, recurrence, categorizing. Pure. |
| `src/app/` | Logic modules at the top, `ui/` (primitives, gestures, sounds, tokens), `components/`, `screens/`. |
| `src/sw/` | `sw.js` (offline shell, push, notification pictures) and `act.ts` (a notification's buttons without the app). A separate program: it can be a build behind the page. |
| `mcp/` | Claude's connector: an MCP server that is one more device of mine. Core and smart only. |
| `worker/` | The relay: a Durable Object per household. It only ever holds sealed blobs. `whatsapp.ts`, `chat.ts`, `mailbox.ts`: our WhatsApp contact (docs/10-WHATSAPP.md). |
| `src/styles/` | `tokens.css`, then one file per component family. |
| `tests/unit/`, `tests/e2e/run.mjs` | Tests. The e2e file is one script of checks, in order. |

## Rules the tests enforce

- **Layers** (`architecture.test.ts`): core and smart never import the app; the relay shares no
  code with it, except `smart/` and `core/dates.ts` (its WhatsApp contact reads words as the app does); `ui/` knows nothing about the Hub; components never import screens; app logic
  never imports what it draws; the worker bundle (`sw/act.ts`) never reaches React.
- **Design tokens** (`tokens.test.ts`): spacing, radii, type sizes, control heights, durations
  come from `tokens.css`; `-webkit-backdrop-filter` is written before `backdrop-filter`.
- **Glyphs**: components name a meaning (`G.subtask`), never a raw icon name.

## Conventions

- One component per recurring piece (`ui/primitives.tsx`, `ui/edit.tsx`); extend, don't fork.
- Inline controls over buttons with words; show, don't tell; no red; every change has Undo.
- Comments say why, in plain words. Keep `docs/03` (design), `04` (features), `05`
  (architecture) in step with the code in the same change.

## Checking UI work

Look at it in a real browser; unit tests don't see layout or gestures.

- Playwright and Chromium are installed (`require('playwright')`). Touch gestures: CDP
  `Input.dispatchTouchEvent` (see `swipeRow`, `dragRow` in the e2e file).
- Notifications need a headed browser for permission: `xvfb-run -a node script.cjs`, then CDP
  `ServiceWorker.deliverPushMessage` with a sealed payload.

## Things that bite

- Anything that opens over something else is a layer (`ui/layers.ts`: `useLayer`, `usePanel`), or
  Back, Esc and a tap outside close too much. No Esc or outside-tap listeners of its own.
- Rows slide while a drag reorders them: `outline.ts` reads where rows *rest*, not where they're drawn.
- A row in the hand is the drag's; the swipe (`ui/swipe.ts`) must stand down.
- "Is this page old?" is answered by the server's build, not the worker's (`pageState`, `update.ts`).
- The relay's log only grows, and three things lean on that: going back in time (`core/replay.ts`),
  the off-site copy (`scripts/backup.mjs`), and a phone refilling a hub that lost its log
  (`epoch`, `Store.reseed`). Never compact or rewrite `ops`. `scripts/backup.mjs` runs in the
  nightly job with nothing installed: Node's own modules only.
- One op may be 64 KB sealed. A thing sent whole (a scope move, a reseed) goes through `inParts`.
- A push payload must stay under 3000 characters; reminders due together are bundled (`worker/bundle.ts`).
- Apple's push service answers 400 to a `Topic` it doesn't like, and the push is lost: topics are
  digests (`topicOf`, `worker/webpush.ts`), and a refused one is retried without.
- An iPhone's keyboard covers the page instead of shrinking it: what must stay above it reads
  `--kb` (`ui/keyboardRoom.ts`), as sheets do.
- The web can't set a notification's sound, its frame, or the app icon Android shows beside it.
- On Apple devices every push must show a notification, and an installed app's name has no
  "Safari" in it: `APPLE` in `sw.js` goes by the device. A few silent pushes and the phone drops
  the subscription; the app takes it up again at start (`pushOn`). There the worker shows words
  only and waits on nothing; "nothing came" is answered by the line under Settings → Notifications
  (`pushlog` on the relay, `logPush` in the worker).
