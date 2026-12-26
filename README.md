# Gila Hub · Life together, sorted.

**A shared home for two people's groceries, chores, plans and private lists.** It's free, private, and runs on iPhone, Android, Mac and Windows.

<p align="center"><img src="public/icons/icon-512.png" width="128" alt="Gila Hub icon: the word gila in a black serif on an acid-yellow tile"></p>

**G**uy + H**ila** = **Gila**, and גִּילָה means *joy* in Hebrew. The look follows Tasky by H3Y Lab: a calm light canvas, one color card per screen, inline chips and two name-tag cursors.

| | |
|---|---|
| 🛒 **Shopping** | A folder looked at by tag: things sort into their aisle by themselves (Hebrew and English), never twice, urgent ones on top. Things kept in stock are counted, not ticked. |
| ✨ **Chores** | Two repeats in plain words: *every N days after it's done* and *on set days*. Tick any time; nothing piles up. Taking turns, and ♡ thanks instead of scores. |
| 📋 **Folders** | As many as you like, one inside another, each its own colour. Tasks hold subtasks as deep as you need. Swipe a task right to say you're on it; drag to reorder or nest. |
| 🔒 **Privacy** | **Ours · Mine · Only me** on every folder *and* every task. "Only me" is sealed with your own key, so your person's phone can't read it. |
| ⏰ **Reminders** | Through your own relay, end-to-end encrypted. A notification is the task itself: tick it or put it off right there. |

## Use it

### 1. Deploy your hub (once, free, ~5 minutes)

Gila Hub runs on **your own free Cloudflare account**: one Worker serves the app *and* a tiny relay that only ever stores encrypted blobs. Two people use well under 1% of the free plan.

```bash
npm install
```

```bash
npx wrangler login
```

```bash
npm run deploy
```

You'll get an address like `https://gila-hub.<you>.workers.dev`.

**Prefer zero terminals?** Add `CLOUDFLARE_API_TOKEN` (use the "Edit Cloudflare Workers" token template) and `CLOUDFLARE_ACCOUNT_ID` as GitHub repository secrets. Every push to `main` then deploys automatically ([`deploy.yml`](.github/workflows/deploy.yml)).

### 2. Install it on every device

| Device | How |
|---|---|
| iPhone / iPad | Open the address in Safari → **Share** → **Add to Home Screen**. |
| Android | Open in Chrome → **Install app**. |
| Mac | Safari → **File → Add to Dock**, or Chrome → **Install**. |
| Windows | Edge or Chrome → **Install Gila Hub**. |

### 3. Pair

1. Open Gila Hub, tap **Get started**, type your name, pick a color and choose the folders you want.
2. Tap **Bring your person in** to get a one-time code.
3. On their phone, open the installed app → **I have a code**.
4. To add your own laptop, tap **Add a device** under your card in Settings.

## How it stays private

- **Local-first.** Your data lives on your devices and works fully offline. Every field syncs on its own, so two people editing at once never overwrite each other.
- **End-to-end encrypted.** Every change is sealed with AES-256-GCM before it leaves the device. The relay sees ciphertext and timestamps only. It can't read a single item, name or note. (If you set up the optional [WhatsApp contact](docs/10-WHATSAPP.md), what you send *it* is read on arrival, then sealed.)
- **"Only me" is real.** Private items use a personal key that never reaches your partner's devices.
- **No accounts, no analytics, no third parties.** Fonts are self-hosted, and the only server is yours.
- **Your data is yours.** Export and import JSON from Settings.
- **Hard to lose.** Go back in time to before a mistake; a nightly sealed copy outside the hub brings everything back if the hub itself is lost. See [Not losing it](docs/08-BACKUP.md), and set the copy up once you've deployed.

## Docs

1. [Features](docs/04-FEATURES.md): what the app does today.
2. [Design system](docs/03-DESIGN-SYSTEM.md): every screen, component, scale and motion rule.
3. [Architecture](docs/05-ARCHITECTURE.md): layers, local-first sync, encryption scopes, pairing, push.
4. [Today](docs/07-HOME.md): why the home page is the way it is.
5. [Not losing it](docs/08-BACKUP.md): recovery codes, going back in time, the off-site copy, and what to do if the hub is gone.
6. [WhatsApp](docs/10-WHATSAPP.md): a contact we write to that adds things here; setting it up, and who can read what.
7. Background: [Research](docs/01-RESEARCH.md), [Brand](docs/02-BRAND.md), [Plan](docs/06-PLAN.md).

## Develop

```bash
npm run dev           # app on :5173 (local-only mode)
```

```bash
npm run dev:worker    # relay on :8787 (in a second terminal; Vite proxies /api to it)
```

```bash
npm test              # unit tests: sync engine, privacy scopes, parsers, recurrence, RFC 8291 push crypto; and the rules the code keeps (token scales, layers)
```

```bash
npm run e2e           # two browsers pair and sync through a local relay
```

```bash
npm run typecheck
```

```bash
npm run glyphs        # regenerate src/app/ui/icons.gen.ts after adding a row to MAP in scripts/build-glyphs.mjs
```

```bash
npm run icons         # regenerate public/icons (the app icon, and each notification kind's status-bar mark)
```

Stack: Vite, React 19 and TypeScript, with a hand-built design system and no UI framework. Icons are Gila Duo, generated from Phosphor Duotone at build time. The sync engine is a field-level last-writer-wins replica with hybrid logical clocks. The relay is a Cloudflare Worker plus SQLite Durable Objects, and Web Push is implemented with WebCrypto only.
