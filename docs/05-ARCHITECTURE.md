# 05 · Architecture

## Constraints → decisions

| Constraint | Decision |
|---|---|
| Completely free | No app-store fees. A **PWA** hosted on the **Cloudflare Workers free plan**, which you own. No paid services. |
| Private | **Local-first** data on each device, plus an **end-to-end encrypted** relay that only ever stores ciphertext. No accounts, no analytics, no third-party scripts, self-hosted fonts. |
| Cross-platform | One web codebase, installable on iPhone/iPad (Safari → Add to Home Screen), Android (Chrome → Install), Mac (Safari *Add to Dock* or Chrome) and Windows (Edge/Chrome → Install). |
| Two people, many devices | A household has 2 members (N supported), each with any number of devices. |

```
 Guy's phone ─┐                                       ┌─ Hila's phone
 Guy's Mac ───┤   WebSocket, ciphertext only          ├─ Hila's laptop
              ▼                                       ▼
        ┌───────────────── Cloudflare (your free account) ─────────────────┐
        │  Worker: serves the PWA (static assets) + /api                  │
        │  Durable Object "Household" (SQLite): encrypted op log,        │
        │     push subscriptions, encrypted reminder queue, alarm        │
        │  Durable Object "Invites": short-lived encrypted invites       │
        │  Durable Object "WhatsApp": our contact there, if it's set up  │
        └─────────────────────────────────────────────────────────────────┘
              │ every night, still sealed (a read-only key)
              ▼
   A private GitHub repository of ours: the off-site copy (08 · Not losing it)
              │ Web Push (VAPID, RFC 8291 encrypted)
              ▼
   Apple / Google / Mozilla push services → service worker decrypts → notification
```

## Client

- **Vite + React 19 + TypeScript.** No UI framework: a hand-built design system (`src/styles`).
- **Store (`src/core/store.ts`)**: an in-memory replica, persisted to IndexedDB.
  - Every entity is a map of fields, and **every field carries its own Hybrid Logical Clock** timestamp (`src/core/hlc.ts`).
  - Merge = keep the newest timestamp per field: deterministic, commutative, idempotent.
  - Two people editing different fields of one item never conflict. For the same field, the same winner is chosen on every device.
  - Fields merge one by one, so a rule that spans two entities can be broken by two fair writes at once: I put task X under Y while my person puts Y under X, and each `parentId` wins on its own. Tree walks (`descendants`, `ancestors`) visit each task once, so such a loop never hangs a screen, and `Hub.mendTree` opens it: the task whose move is the oldest comes out to the top of its folder. Every device picks the same task and writes the same op, dated by the newest move in the loop (`Store.amend`), so they agree at once and a later move is never overwritten. It runs at start and whenever the store changes (`src/app/runtime.ts`). Two folders put inside each other at once loop the same way; `Hub.mendFolders` lifts the one with the smallest id back to the top.
  - Deletes are tombstones. Ordering uses fractional index keys (`src/core/order.ts`), so a reorder touches one item.
- **Outbox**: every local write is queued as an op, so the app works offline indefinitely. Ops are sealed only at send time.
- **Domain layer (`src/core/hub/`, the `Hub`)**: every change anyone makes (add, tick, move, set privacy, count stock…) expressed as store writes, with every privacy rule in one place. `base.ts` is the class and its core (people, folders, the tree: `isLive`, `treeIds`, `isWithin`, `isUnder`, `siblings`); each subject adds its methods from its own file (`privacy`, `requests`, `items`, `tick`, `twins`, `stock`, `adding`, `tags`, `notes`, `ideas`, `questions`, `photos`, `backup`, `migrations`). Import it from `core/hub`. Where a household starts lives in `src/core/seed.ts`; folder and task keys (`l:<id>`, `t:<id>`) and preferences record ids (`prefs:<member>`) in `src/core/keys.ts`.
- **App layer (`src/app/`)**, in four rings, each importing only inward ([`tests/unit/architecture.test.ts`](../tests/unit/architecture.test.ts) fails when one doesn't):
  - *what the app knows* (the modules at the top of `src/app/`): what screens show (`views.ts`, `query.ts`, `home.ts`, `tabs.ts`, `highlights.ts`), how it's said (`labels.ts`), privacy rules (`privacy.ts`), reminders and notifications, the plain stores (`prefs.ts`, `router.ts`, `search.ts`), and starting up (`boot.ts`, `runtime.ts`). No components.
  - `ui/`: the design system (see 03 · Design system). It knows nothing about the Hub.
  - `components/`: pieces of screens, which do. Never a screen.
  - `screens/`: whole pages (`Today`, `Folders`, `FolderScreen`, `ItemScreen`, `Settings` with its sections under `settings/`, `Onboarding`). Only `App.tsx` puts them together.
- **Layers** ([`ui/layers.ts`](../src/app/ui/layers.ts)): whatever opens over something else (a sheet, a chip's panel, a picker, the + menu, search, an edit mode) is a layer, and a dismissal takes away the last one opened, and only that. Each takes a step in the history (`router.sheetOpened`), so Back closes it; Esc is handled once for the whole app (`dismissTop`), and on a sheet with unsaved work it asks as Back does (`ui/backGuard.tsx`), and so do the sheet's own ×, a pull down and a tap outside (`useSheetHeld`: the sheet is told it holds something, and asks instead of closing); a tap outside closes the top layer, and on a scrim that tap is spent there. A new page puts the small ones away first (`navigate`), so no dead step is left for Back. Whoever holds the `open` state calls `useLayer` / `usePanel`; nothing listens for Esc or outside taps on its own.
- **One thing in several places** (`core/hub/twins.ts`): every copy carries the same `linkKey`; `copies()` finds the others, and ticking, renaming and deleting go through them. The first two also point at each other with `linkId`, which is all an older build reads.
- **Menus** ([`components/ItemMenu.tsx`](../src/app/components/ItemMenu.tsx)): a task's "…" stands on its own (give it the id), so its page and its row (three dots, or a right click) open the same one. From a row (`settings`) it also has the page's chips (`TaskSettings`, one component for both); their changes go through [`putBack.ts`](../src/app/putBack.ts), which makes one Undo of them when the menu closes. A folder's menu lives with its screen; App provides it to cards through [`menus.ts`](../src/app/menus.ts).
- **Smart layer (`src/smart/`)**: quick-add parser, bilingual categorizer, recurrence engine, buy-again suggestions, loose matching for search (`fuzzy.ts`: typos forgiven by the slip), our question of the week (`questions.ts`: the bank, and which week asks which: weeks run Sunday to Saturday for both of us, counted from the first, and the bank only grows at its end, so every device picks the same one with nothing stored). All pure functions with unit tests and no network.
- **Claude's connector (`mcp/`)**: an MCP server on stdio for Claude Desktop / Claude Code, run on our own computer. It is a device of mine (paired with an *Add a device* code; keys and its copy in one JSON file, `FilePersistence`), a `Store` + `SyncClient` + `Hub` as the app has, with tools that call Hub methods and keep their Undo. Core and smart; of the app only what it says to us, so Claude's changes land as mine would from the app: `reminders.ts` (put on the relay at once), `notify.ts` and `activity.ts` (my person hears asks, "did it", what's added and ticked), `template.ts` (a folder's task template) (`architecture.test.ts`). Bundled to `mcp/dist/gila-mcp.mjs` by `npm run mcp:build`. Its runs of changes (split at a pause of `RUN_GAP`, 30 minutes) are found by the fields whose clock names its device (`Hub.runs`, `Hub.runSince`) and put back from the log read up to just before it (`Hub.revertRun`, `storeAt`); its own undos are signed as another node (`Clock.as`), and `Member.takenBack` marks how far it has been taken back. See [09 · Claude](09-CLAUDE.md).
- **Service worker (`src/sw/sw.js`)**: precaches the app shell for offline use, receives push and decrypts it with the household or personal key from IndexedDB, and handles notification taps. A notification's Done / Tomorrow run in `src/sw/act.ts`, bundled on its own with the core it needs (and no React: the test above keeps it so).

## Data model

| Table | Purpose |
|---|---|
| `member` | Name and line color per person, and what's mine to arrange: my bar (`tabs`), what's pinned inside each of its tabs (`tabPins`, tab → things, `tabs.ts`; the first version's `inTabs`, with no tab per pin, is read under the tab holding each until the first write), my Today (`home`). |
| `list` | A folder (the UI's word; the table keeps its first name): name, color, icon, owner, visibility, order, the folder it sits in, how it's looked at (list, cards, by tag), its task template. Older data may carry a kind or flavor; they're read once and converted (`hub/migrations.ts`). |
| `item` | Everything on a list. Nests via `parentId` without limit. Holds dates, repeat rule, owner, privacy, urgent flag, aisle, a stock count for things kept stocked, and Ongoing (`ongoingAt`, `ongoingBy`: swiped in, since when, by whom). Done in Ongoing is a tick, or for a kept-stocked thing its count back above buy-at (`model.ongoingDone`, `views.ongoingOf`, given the folder's id except by tag: the card then has only its own, and an inner folder's stay in its group); `clearDone` files the ticked away and only takes the counted out; `emptyOngoing` is that plus everything still open taken out, untouched. A subtask can be in Ongoing by itself: it's in its task's card (`views.taskOngoing`, on the task's page), not its folder's (`FolderView.steps` only tells "On it"); done there, `clearDone` and `autoArchive` only take it out, never file it. |
| `log` | Completions of repeating items and purchases (for history, ♡ thanks and buy-again). |
| `memory` | Learned aisle corrections per item name, shared by both partners. |
| `tag` | Our tags (aisles among them), in the order we walk them. |
| `note`, `photo` | Sticky notes left for each other; photos on tasks and folders. |
| `settings` | The household's record, and each person's own preferences (`prefs:<member>`, in their personal scope). |
| `moment` | Kept for what was saved by an earlier version (and old backups); nothing reads or writes it now. |
| `idea` | Ideas for Gila Hub itself: text, author, manual order, edited / resolved by whom and when. Always household scope. |
| `answer` | One of us answering the week's question: id `<week>.<member>` (so my devices write the same one), the question as asked (with `{them}` for the other's name), the words, when. Household scope; the app opens the other's answer only to whoever has answered too. "Another one" before either answers is `questionSwap` on the household's `settings` (`<week>:<n>`). |

A device that meets a table it doesn't know yet (an op from a newer version) keeps and syncs the record but shows nothing until it updates.

## Privacy model: scopes and keys

- **Household key** (32 random bytes). Shared by every device of both partners.
- **Personal key** (32 random bytes per member). Only on that member's devices.
- Every entity lives in a **scope**:
  - `h`: sealed with the household key.
  - `p:<member>`: sealed with that member's personal key.
  - Scope is derived from privacy: a private list, a private item, or any private ancestor puts the entity in the owner's personal scope.
- **Changing scope** (`Store.setScope`) does two things. It announces the move under the *old* scope, so devices that could see the item learn it left. Then it replays the full state under the *new* scope.
  - A device that can't read the new scope **purges** the entity and keeps only a marker, so stale ops can't resurrect it.
  - Making something shared again replays it under the household key.
- **Cipher**: AES-256-GCM with a random 96-bit IV per op. The associated data binds each ciphertext to `household | scope`.
- **Relay auth**: devices present `HKDF(householdKey, "gila-hub/auth")`. The relay stores only its SHA-256 and can never derive the key.
- **What the relay can see**: opaque blobs, sizes, timestamps, which scope (household vs. *whose* personal) each blob belongs to, push endpoints, and reminder fire times. **It cannot see** any list, item, name or note. The one exception is ours to turn on: what we send its WhatsApp contact it reads as it arrives, then keeps only sealed, and it knows the names of the folders we offer there ([10 · WhatsApp](10-WHATSAPP.md#who-can-read-what)).

## Pairing (no accounts)

1. Guy taps **Invite Hila**. His device makes an 8-symbol code (`K7QM-2XPA`, ~40 bits) and stretches it with **PBKDF2-SHA-256 (210k iterations)** into an AES key *and* a lookup id.
2. It uploads `seal(invite, key)` under that id. Invites expire after 30 minutes and are deleted when claimed.
3. Hila types the code, or opens the link, inside her installed app. Her device derives the same id and key, fetches and opens the invite, and joins with her name and color.
4. **Partner invites** carry the household key only. **Add-my-device invites** also carry your personal key and member id, and may say `readOnly` (for an AI agent's connector: `Session.readOnly`, the connector offers only reading tools and its `Store.readOnly` refuses every local write, `ReadOnlyError`). It is said inside the sealed invite, so the agent can't widen it through the connector; it is not a key of its own (see [09 · Claude](09-CLAUDE.md#read-only)).
5. The server-visible id comes from the same slow derivation, so the code can't be brute-forced from server data. Online guessing is bounded by expiry and the platform's request limits.

> iOS note: home-screen web apps have storage separate from Safari. That's why joining happens *inside the installed app*, by typing the code, rather than only through a link.

## Sync protocol (WebSocket, JSON)

```
client → {type:"hello", dev, member, cursor, label?}           // label: its name, sealed
server → {type:"ops", ops:[{seq, k, c}], cursor, more}      // paginated backlog
client → {type:"pull", cursor}                              // next page while more=true
client → {type:"push", ops:[{cid, k, c}]}                   // sealed outbox entries
server → {type:"ack", acks:[[cid, seq]], cursor}            // sender
server → {type:"ops", ops:[…], cursor}                      // everyone else, live
server → {type:"mail"}                                      // something from WhatsApp waits to be added
client ↔ {type:"presence", state:"on:<folderId>"|null}      // ephemeral: who is on what, never stored
```

Beside the socket, over HTTP: `POST mail` (`boxes`, `take`, `got`) and `POST whatsapp` (`code`,
`offer`, `forget`, `state`) are the WhatsApp contact's ([10 · WhatsApp](10-WHATSAPP.md#how-it-holds-together)).
 `GET export?after=` pages the sealed log itself (the app, for going
back in time: its own scopes; the off-site copy, with its own read-only key: every scope),
`POST backup` sets or takes away that key, and `POST import` puts a copy into a hub that holds
nothing yet.

- **My devices** (`devices` on the relay, `DevicesSheet`): each device names itself in `hello` (`label`, sealed with the household key, `sealLabel`), and the relay keeps when it was last seen. `GET devices` lists them; `POST unpair` marks one gone: its sockets are told `removed` and closed, its push subscription dropped, and every later `hello` or `push` from it turned away. A client told `removed` wipes itself (`SyncClient.onRemoved`). This stops a device of ours, not someone who copied its keys: they could connect under a new device id. That would take a new household key, which we don't do.
- The relay only sends a device the scopes it may read (`h` + its member's personal scope).
- Pages are small (≤ 250 ops) to stay well inside the free plan's 10 ms CPU per invocation.
- WebSocket Hibernation keeps the Durable Object asleep between messages, so idle connections cost nothing.
- **Is this page an old build?** (`pageState` and `watchForUpdates`, update.ts) The server decides, not the worker: the worker's script names its build (`BUILD` in sw.js), and the page fetches it fresh. The newest page is never told to refresh, even while its worker is a visit behind (the worker is nudged, and Settings says notifications are still on the older build); an old page is offered Refresh once the worker that serves it is the new build. Offline, a worker that doesn't know the page's code means the page is old.
- **Caught up** (`SyncClient.whenCaughtUp`): `start` returns while the backlog is still on its way. Whatever must not act on a half-filled store waits for the last page: a new device binding its preferences, making its private To-Do and the migrations that tidy older data. A device that has been caught up before doesn't wait, so it works offline.
- **Which log is this?** Every page of `ops` names the relay's log (`epoch`: when this hub first
  let the household in, or took a copy back). A device that meets another log than the one it
  knew starts over on a new connection (cursor 0) and, once caught up, sends everything it holds
  (`Store.reseed`): each thing whole under its own scope, in as many ops as its size takes
  (`inParts`: a photo is bigger whole than one op may be), every field with the clock it already
  had, so nothing gets newer than it was. A wiped hub is filled again by any phone that
  outlived it; one put back from last night's copy gets today topped up.
- **The past is in the log** ([`core/replay.ts`](../src/core/replay.ts)): the relay only ever
  adds. `storeAt` opens the log into a store that is saved nowhere, keeping of each change what
  had been written by the moment asked for (`clip`: field by field, by each field's own clock; a
  move between scopes made later is left out whole). `Hub.rewindPlan` sets that store against
  now (gone, changed) and `Hub.rewind` writes it back as ordinary new writes, so it syncs and
  can be undone: never `member` or `settings`, never what I can't read now, and each thing sealed
  again the way its privacy, as put back, says. The same reading, given a recovery code and the
  off-site copy's files instead of a hub, is [`core/offline.ts`](../src/core/offline.ts).
- **The off-site copy** ([08 · Not losing it](08-BACKUP.md)): `scripts/backup.mjs pull` appends
  the sealed log to files, with the hash that lets our devices in and our recovery copies (the
  relay keeps track of which are this household's: `recs`); `restore` puts them into an empty
  hub. Its key is a second, read-only one (`kv.backup` holds its hash).
- **Backups** carry every table (`BACKUP_TABLES`, `Hub.exportBackup`), and a restore seals each row the way its privacy says: private tasks and their photos, and a person's own preferences, under the personal key.

## Reminders & push

- When an item with a reminder changes, the editing device upserts `{id, at, members, sealed payload}` to the relay and schedules the next few occurrences of repeating items.
- The Durable Object sets an **alarm** for the earliest reminder. On alarm it sends **Web Push** with a VAPID JWT (ES256). The payload is encrypted per RFC 8291 (`aes128gcm`), verified against the RFC's published test vector.
- VAPID keys are generated by the Durable Object on first use, so there is nothing to configure.
- The service worker opens the app-level sealed payload with the key in IndexedDB, then shows the notification. Push services and the relay see only ciphertext.
- While I'm looking at the app the worker hands a push to the page instead (it shows as a card there). Never on Apple devices (`APPLE`, sw.js): there every push must show, or the phone stops delivering, and a suspended app can still say it's in front. If the phone did drop the subscription, the app subscribes again at start when notifications were on (`pushOn` in this device's meta).
- On Apple devices the notification is words only, at once: they show no picture, mark or button of ours, and a worker woken with the app closed may never finish drawing. Everywhere, each step before `showNotification` has a time limit (`within`), and a refused notification is shown again as words alone.
- What became of the last push is kept at both ends: the relay per device (`push:<dev>`, read by `pushlog`), the worker in its cache (`logPush`). Settings → Notifications says it in a line (`lastPushText`); a subscription the relay was told is gone is replaced at start.
- A push's `Topic` is a digest of the thing's name (`topicOf`), never the name: Apple's service turns away (400) some names the standard allows. A push refused with its topic is sent again without it.
- **What a note says of itself** (`NotePayload`, runtime.ts): its `kind` (reminder, ask, did, back, note, onit, urgent, added, question, answer), who it's `from`, how a reminder is put off (`later`: hour or day), whether it waits for my `ok`, and its `face` (a colour by name with a glyph ref or a letter: the folder's, or the sender's). The build leaves the glyphs beside the worker as data (`glyphs-app.json`, precached; `glyphs-lib.json`, fetched when a library icon is needed) so it can draw that picture itself. The worker picks its picture, buzz and buttons from that (sw.js); the app shows it as that thing (Arrivals). A note from an older app has none of these and is read as before.
- **Its buttons** (sw.js → `act.ts`, or the open app): `done`, `ok` (the asker's tick), `later` (`Hub.later`: an hour on, the next time of a fixed repeat, or tomorrow) and `onit` (Ongoing). With no window open the worker does it itself, from this phone's data, and sends it.
- **Our question** goes the reminders' way (`weeklyQuestions` in reminders.ts): every day at each one's own time of day for the next two weeks, one per person per day (each reads it about the other; after Sunday it says when the other has answered: "Answer to reveal Hila's answer"), dropped once they've answered or if they turned it off (`Member.questionAlerts`). An answer (`app/question.ts`) is pushed to my person once the toast's Undo has gone by (`onExpire`): "Guy answered", with my words only if theirs is in already (`answeredNote`, which the app also uses for what arrives while it's open).
- **One push for what comes due together** ([`worker/bundle.ts`](../worker/bundle.ts)): on an alarm the relay packs each phone's share of the due reminders into `{"b":[sealed, sealed, …]}` (split to fit a push), still unable to read any of them. The phone opens the ones it can and shows each as its own notification, the first with sound and the rest silent (`show`, sw.js); while I'm looking at the app they are one card there (`briefOf`). Only phones whose app said it understands this (`v: 2` when it subscribes; stored per phone) get bundles; the rest get them one by one. One note alone always goes plainly.
- **"There's mail"** (`{"mail":1}`, to phones with `v: 3`, never Apple's): the one push that isn't a sealed note. The worker asks an open page to add it, or adds it itself (`collect`), and then says what it added without a sound.
- **On it** (`useOnIt` in the folder page): while something I swiped into Ongoing is open in a folder and I'm looking at it, the relay holds my presence (`on:<folderId>`) and my person's devices show it (Today's notice and name tag, the live dot on that tab). Their phone also hears it once per half hour per folder ("Guy is on Shopping. Need anything?"), unless they turned it off in Settings (`Member.shopAlerts`, read by the sender). What they add as urgent there meanwhile is pushed to me (`usePingUrgent`).
- **What I add and tick off** (`Activity`, [`app/activity.ts`](../src/app/activity.ts)): my person is pushed "Guy added to Shopping · Milk" and "Guy did it · …". It listens to this device's own writes (`Store.watchWrites`: the same telling undo gets, silent inside `Store.quiet`, never for what sync brings), so every way of adding or ticking is covered without each one having to say so: a new item, one brought back, a tick, a repeat done this time (by the line it writes in the log), a count brought back over its buy-at. Nothing goes at once: it waits until I've been still just longer than a toast's Undo (and never more than 20 s), then reads each thing as it is now and says only what still stands, several as one note. Left out: Only me things, a receiver who turned it off (`Member.activityAlerts`, read by the sender), subtasks said with their task, copies of one thing, anything older than a minute (a restored backup), and what was already said in its own words (`told`: an ask, "did it", urgent while they're on it). A notification's Done with no window open says it too (`act.ts`).

## Deploy (free)

```
npm install
npx wrangler login        # opens the browser once
npm run deploy            # vite build + wrangler deploy
```

This gives you `https://gila-hub.<you>.workers.dev`. Open it on each device and install it. A GitHub Action (`.github/workflows/deploy.yml`) can deploy on every push to `main` once you add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as repository secrets.

**Free plan headroom** for two people: roughly 1–3k requests/day against a 100k limit, and a few MB of storage against 5 GB.

## Testing

- **Unit (Vitest)**: store convergence and privacy transitions, HLC, order keys, crypto, invite derivation, recurrence rules (early/late/collapse), quick-add parser (EN/HE), quantity parser, categorizer, buy-again.
- **Rules the code keeps** (also Vitest): every stylesheet stays on the token scales (`tokens.test.ts`), and the layers above import only inward (`architecture.test.ts`).
- **Web Push**: RFC 8291 Appendix A test vector.
- **End-to-end (Playwright)**: two browser contexts (Guy & Hila) against `wrangler dev`. They pair, add items, see live sync, and confirm "Only me" items never reach the partner. Near the end: a deleted task is brought back from the past, the off-site copy is taken and opened with no hub, and put into a second, empty relay where a new phone recovers.
- **Visual**: the end-to-end run saves screenshots at phone and desktop widths.
