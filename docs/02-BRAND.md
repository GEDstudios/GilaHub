# 02 · Brand

## The name

**Gila Hub.** **G**uy + H**ila** = **Gila**, and **גִּילָה** (*gila*) is Hebrew for **joy**. The hub is the one place your shared life lives.

> ### Life together, sorted.

---

## What we stole, read closely

**Tasky, AI Task Organizer**, by [H3Y Lab](https://www.h3ylab.com/details/tasky-productivity) (Buenos Aires, 2024; [Behance case study](https://www.behance.net/gallery/200074661/Tasky-AI-Task-Organizer-UX-UI-Design)).

A first pass copied Tasky's surface: color everywhere, heavy black buttons, a bubbly serif. That missed the point. Looked at closely, Tasky's screens are mostly **calm near-white and soft gray**, with **one moment of saturated color** per screen. Its controls are **small gray pills**, and you change things **inline** ("Want to modify something?" followed by chips). This version follows that.

| Tasky does | Gila Hub does |
|---|---|
| Near-white canvas (`#FAFAFA`), gray tiles (`#ECEDEE`), ink text | Canvas `#FAFAF8`, tiles `#F0F0ED`, ink `#0A0A04`. Light only. |
| One big color card per screen: "Biology test, starting tomorrow, 2 times a week" | Every folder, item and new thing is a color card: serif title, one plain sentence underneath ("Tomorrow at 6 pm, then every Sun.") |
| "Want to modify something?" with gray chips under the card | The same, everywhere: **Date · Repeat · Remind me · Who · Ours · Urgent**. Tap a chip and its options open right below it. |
| "You have 4 tasks to tackle today" next to overlapping tag pills | Today's summary card, with the folders involved |
| Stacked color strips with big serif numbers | "This week": to buy, chores ready, done together. Only the numbers that aren't zero. |
| Name tags with cursors ("Juan", "Delfina") | The welcome screen: "Guy" and "Hila" pointing at the headline. Your own tag when you pick your color. |
| A refined serif for titles and numbers, a clean sans for everything else | **Newsreader** (titles, numbers, wordmark) and **Figtree** (interface). **Frank Ruhl Libre** and **Heebo** for Hebrew. |

### What we changed

- **Two people, not a team.** The cursors are always the two of you.
- **No scores.** Tasky celebrates streaks and percentages. We show one shared number ("done together this week") and never compare partners.
- **Privacy is visible.** Ours, Mine and Only me sit in the same chip row as the date.
- **Fewer choices.** Six colors, a soft twin of each, gray, white and one of your own, four starter folders, four repeat options plus "custom". No themes.

## Logo

The wordmark is **gila** *hub*: Newsreader Medium, with *hub* in italic. The app icon is "gila" in black on a lemon tile.

Icons: an ink line and a light that switches on, in your color.

## Palette

| Name | Hex | Use |
|---|---|---|
| Lemon | `#EAFF00` | Signature. The icon, urgent |
| Pink | `#FBC6F2` | Folders |
| Lilac | `#B88EFE` | Folders, done together |
| Sky | `#24D1FE` | Folders |
| Mint | `#1BB36A` | Folders, sync is healthy |
| Amber | `#EFB43D` | Folders |
| Pale lemon | `#F7FFCF` | Quiet: lemon's soft twin |
| Pale pink | `#F5DAF0` | Quiet: pink's soft twin |
| Pale lilac | `#E5D9FF` | Quiet: lilac's soft twin |
| Pale sky | `#B1EBFF` | Quiet: sky's soft twin |
| Pale mint | `#B9EFCB` | Quiet: mint's soft twin |
| Pale amber | `#F9DCA9` | Quiet: amber's soft twin |
| Gray | `#DDDCD6` | Quiet: folders, tasks, subtasks |
| White | `#FFFFFF` | Quiet: a folder; on a task or subtask, "none of its own" |
| Ink | `#0A0A04` | Text, primary buttons |
| Canvas / Tile | `#FAFAF8` / `#F0F0ED` | Background and grouped rows |

The first six are the bright ones: a person's colour is one of them (it lights their icons and fills their name tag, so it has to show), and every new folder gets one at random, preferring colors no other folder uses. The quiet ones are there to be chosen, for a folder, and for a task or a subtask, whose row then takes the colour. Text on every color is ink.

**A soft twin of each.** Under each of the six, in a picker, sits its own lighter version, so the quiet colours are plainly the same family. They aren't picked by eye: each is worked out from its bright one in OKLCH, a colour space where equal steps look equal ([`core/color.ts`](../src/core/color.ts), checked against the culori library). Its **hue** is its bright one's. Its **chroma** is half of that one's, and no more than 0.075, so the six twins stay level. Its **lightness** is 0.906, a little lighter than pink, the palest of the six; lemon and pink, already that light, go a step lighter than themselves. [`tests/unit/palette.test.ts`](../tests/unit/palette.test.ts) works them out again and fails if `tokens.css` says otherwise, so changing one of the six says what its twin becomes.

**One of our own.** The last dot of the palette opens the device's colour picker. What's picked is kept in its hue and, if it has to be, lightened until ink reads on it as well as on mint, the darkest of the six (7:1). The last six made are kept (mine, on all my devices) and offered again in a row under the palette.

Peach, aqua, powder, butter, lavender, sand and sage were each offered for a short while: nothing picks them any more, and what has one keeps it (`OLD_COLORS`). The values live in `tokens.css` and, for a notification's picture, again in `sw.js` (the same test keeps the two the same).

## Voice

Warm, short, encouraging, never nagging.

| Say | Not |
|---|---|
| You have 4 things to tackle today | 4 OVERDUE TASKS |
| Nothing due today. Enjoy it. | You have 0 tasks! 🎉🎉 |
| since Tuesday | Overdue by 3 days |
| Hila is shopping now. | Shopping session started by user Hila |
| This will disappear for Hila | Changing visibility will restrict access permissions. |
