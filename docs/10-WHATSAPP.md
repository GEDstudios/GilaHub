# 10 · WhatsApp

A contact of our own in WhatsApp. Each of us writes to it from our own phone, in English or
Hebrew, and what we write is added to Gila Hub: no group, no app to open.

| We write | It answers | It's added |
|---|---|---|
| `Shopping: milk, eggs` | ✓ Shopping · 2 things | two things, in Shopping |
| `קניות: חלב, ביצים` | ✓ קניות · 2 דברים | two things, in קניות |
| `private: ring for Hila` (or `פרטי: …`) | ✓ 🔒 Only me | in my own To-Do, only mine |
| `להתקשר לאינסטלטור מחר ב-10` | לאן להוסיף? with buttons | where I tap, tomorrow at 10:00 |

- With no folder named it asks: the folder I used last, **🔒 Only me**, and **More…** for the rest.
  Not answered in ten minutes, it goes to my own To-Do as Only me. Before I've picked folders to
  offer it asks *Both of us* or *Only me*.
- `#shopping` anywhere, `add to shopping - milk` and the folder's name alone on the first line
  name a folder too. Each line is a thing; so are short things between commas.
- Days, times and repeats are read as New in the app reads them, and said back.
- Words only for now: a photo or a voice note is answered, not added.

**When it's in the app.** At once on any device with Gila Hub open. With none open, a phone or
computer that has notifications on adds it by itself (Android, Windows, a Mac in Chrome). Apple
allows no quiet work in the background, so on an iPhone it's added when the app is next opened, by
either of us. What's Only me waits for a device of mine.

## Setting it up (once, about half an hour)

You need the hub deployed, and a Facebook account to open a developer account with. Meta moves
these pages about; the names below are what to look for.

1. **An app.** At [developers.facebook.com](https://developers.facebook.com) → My Apps → Create
   App, choose the WhatsApp use case, and make (or pick) a business portfolio for it.
2. **A number.** The app's WhatsApp → API Setup page gives a **test number**, free. Note its
   *Phone number ID* (not the number itself). Add both our phones under the "To" recipients: a test
   number only writes to phones listed there, and is free for 90 days. A number of our own (one
   that isn't on WhatsApp already) can take its place: `WA_PHONE_ID` changes, the system user of
   step 3 is given its WhatsApp account, and we each connect again.
3. **A key that lasts.** The token on that page works for a day. For a lasting one: Business
   settings → System users → add one, give it the app and the WhatsApp account with full control,
   then Generate token with `whatsapp_business_messaging` and `whatsapp_business_management`. Pick
   *Never* for its expiry if it's offered; with 60 days, it has to be made again when it runs out
   (Settings → WhatsApp says so).
4. **The app's secret.** App settings → Basic → App secret.
5. **Give the three to the hub**: Cloudflare → Workers → `gila-hub` → Settings → Variables and
   Secrets, each at *runtime* (not Build), as a *Secret*, or from a checkout of this repository:
   ```bash
   npx wrangler secret put WA_TOKEN
   ```
   ```bash
   npx wrangler secret put WA_PHONE_ID
   ```
   ```bash
   npx wrangler secret put WA_SECRET
   ```
   They're kept over later deploys. Never in the repository.
6. **Tell Meta where to send messages** (after step 5: the address only answers once the hub has
   all three). WhatsApp → Configuration → Webhook:
   - Callback URL: `https://<our-hub-address>/api/whatsapp`
   - Verify token: `gila-hub`

   Verify and save, then subscribe to the **messages** field.
7. **Publish the app.** Until it's published Meta passes on only its own test messages, not ours. It
   asks for a privacy policy address (App settings → Basic): `https://<our-hub-address>/api/privacy`,
   a page the hub serves itself ([`worker/privacy.ts`](../worker/privacy.ts); keep it true to
   *Who can read what* below).
8. **Connect our phones**, each of us in our own app: Settings → **WhatsApp** → Connect my WhatsApp
   → **Send it**. Then pick the folders it offers.

If nothing comes: Settings → WhatsApp shows why the last answer wasn't sent or delivered, as Meta's own code (190 is a
key that ran out; the rest are in
[their list](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes)). No answer at all to a connected phone means the message never reached the hub: look at
steps 6 and 7.

**What it costs.** Writing to it is free, and so are its first 1,000 answers a month for each number;
what we'd send it is far below that. Past them Meta charges for each answer, but only a WhatsApp
account with a payment method of its own: without one it stops delivering answers and bills nothing
([their pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing),
read in December 2026). So leave the payment method empty. If an answer can't be sent, what we wrote
is added all the same; the buttons are all that's missing, so it goes to my own To-Do unless I named
a folder.

## Who can read what

| | Reads |
|---|---|
| **Meta** | What we write to the contact, and what it answers, folder names included. That's so for every business number on WhatsApp. |
| **The hub** | The message for the moment it arrives, to understand and seal it. What it keeps is sealed. It also keeps, readable: the names and ids of the folders we chose to offer, our first names, how each of us writes days (and time zone), and for eight days which day a message we were asked about was for. A phone is kept as a mark made from its number, with the last four digits to show in Settings. |
| **My person** | Nothing of an Only me message, nor the names of private folders I offer. |

Everything else is as it was: the hub can't read our folders, tasks or notes. So it's best not to
send it a secret, and best to offer a private folder only if its name may be known.

**Disconnect** in Settings makes the hub forget my phone, the folders I offered and the rest above.
Taking the three secrets away turns the whole thing off, and the section leaves Settings.

## How it holds together

- `POST /api/whatsapp` ([`worker/index.ts`](../worker/index.ts)) takes only what's signed with the
  app's secret. One Durable Object, `WhatsApp` ([`worker/whatsapp.ts`](../worker/whatsapp.ts)),
  knows whose phone it is and holds the conversation; its words and WhatsApp's limits (three
  buttons, ten rows, titles of 20 and 24) are pure, in [`worker/chat.ts`](../worker/chat.ts). A
  phone that isn't connected is never answered. WhatsApp sends a message again when it isn't sure:
  each is known by its id for eight days.
- **The mailbox** ([`worker/mailbox.ts`](../worker/mailbox.ts), [`core/mail.ts`](../src/core/mail.ts)).
  Our devices make a key pair for each scope: the hub gets the public half, and the private half
  only sealed with that scope's key. A message is sealed to it at once (ECDH P-256, HKDF, AES-GCM),
  so the hub can put a letter in and never take one out. While it's asking where a thing goes, the
  letter is sealed both ways, for us and for me; only the one I pick is ever handed out.
- **Adding** ([`app/mail.ts`](../src/app/mail.ts)): the relay says `{type:"mail"}` to open apps, and
  six seconds later pushes `{"mail":1}` to one that can work alone (`collect` in sw.js, `mail` in
  `act.ts`). A device takes the letters, which are then its own for half a minute, reads them
  with `readMessage` ([`smart/message.ts`](../src/smart/message.ts)), adds them as from whoever
  wrote them, and says so once they've reached the relay. Ids are made from the letter's, so two
  devices with the same letter still add each thing once.
- The relay reads words with that same `readMessage`, so what it says back is what is added. It's
  the one place the relay shares code with the app (`architecture.test.ts`).
- `npm run e2e` walks it all against a stand-in for Meta's server (`WA_API`).
