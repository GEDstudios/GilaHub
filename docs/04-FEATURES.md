# 04 · Features

What the app does today. If something here is missing from the app, that is a bug: features are
not removed without the owner asking. The end-to-end run (`npm run e2e`) walks most of this.

## Getting around

- **Onboarding**: name and colour, then the folders to start with. No account.
- **Today**: the day's card (how many things, what's next, done/all), then blocks in my order:
  Today (with what's left from earlier), Our question (once there are two of us), Highlights (starred tasks and folders), Us (what my
  person asked, what I asked, done together this week), The week, Coming up, and any folders or
  saved filters I added. **Edit Today** arranges, hides and brings back. Ours ↔ Mine narrows it.
  A saved filter (a filtered list) is one card of rows, each saying what it's set to: folder (and
  inside), tags, due, whose, urgent only; then **Sort by** due date, newest first or oldest first
  (when it was created). A tap opens one row's choices; under them, the first few it finds now,
  in that order. Unnamed, it's called what it asks for (shown as it changes); Edit changes it.
- **Folders**: tilted folder cards, one inside another without limit, drag to reorder, onto
  the bar to pin, or rest one on another to put it inside (out again: onto a step of the path). Kept sticky notes sit under them.
- **The bar**: Today, my pins, Folders. The ✎ at its end (on a computer, right after the top
  bar's tabs) arranges it: it opens Folders with the bar editable, and the ✎ is then Done (on a
  computer, each pinned tab has an × meanwhile, and folders dragged onto the top bar land where let go); follows me to my devices. Crowded, it goes icons-only, then
  docks; hold and slide to pick a tab.
- **Pinned inside a tab**: hold a task (or a subtask), carry it onto a tab of the bar (Today, a
  folder, Folders) and rest there a moment, as you'd rest one task on another to put it under it:
  the tab lights, a note says "Let go to pin in …", and letting go pins it inside (with Undo). A
  quick drop on a folder's tab still moves it there. A folder the same way: carried onto the bar
  it opens a gap to be a tab of its own, as before; held still there a moment, the gap closes and
  the tab under the finger takes it inside (slide along the bar to pick another). Hold that tab and its pins fan out above it:
  slide up onto one and let go to go there, or let go on the tab and the fan stays open to tap,
  each row with an × to take it out (with Undo). On a computer, resting the pointer on a top bar
  tab (or tabbing to it) opens the same as a menu under it.
- **The +**: press it and the choices open at once: Task, Folder, Sticky note. Tap one, or slide
  up to it and let go. `N` on a computer. In New, Add stays at the foot of the sheet, in reach with any
  option open and with the keyboard up. Tapped with nothing written, the card says so and takes
  the cursor (a new folder's too).
- **Search**: everything I can see, with words that narrow it (#tag, urgent, overdue, today,
  this week, mine, ours, done). Can create what it didn't find. A search can be saved onto Today.
  Enter takes the first thing offered: the first result (lit; the arrows move to another), or,
  with nothing found, a new task of what was typed. Typos are
  forgiven: what's a slip away ("tomtao", "dentst"), or has the words in another order, comes
  after what matches as written, as close matches; a #tag a slip away is still read.
- **A right click** on a task, a subtask or a folder's card opens its "…" menu right there:
  delete, move, duplicate and the rest, without going in. On a phone, three dots at the row's end
  (or the card's corner) do the same. A task's or subtask's has everything it can be set to, all in
  sight: date (with time, repeat, notify), urgent, who, who sees it, Ongoing, stock, tags,
  Highlight, a photo, its colour. Several can be changed in one go; closing it offers one Undo for
  them all (what my person changed meanwhile stays).
- **Closing things**: Back, Esc or a tap outside closes only what's on top (an open option before
  the sheet it's in, one sheet of two, the + menu, search, Edit Today), never the page under it. A
  sheet with something written is never thrown away by a slip of the hand: Back, Esc, its ×, a
  pull down or a tap outside asks first (save, or discard), and it drags heavy under the finger,
  shrugging off a flick. (New keeps what's written when tapped outside: it's added.)
- **Settings** from anywhere: my avatar is in every page's header (on a computer, in the top bar).
- **On a computer**: a top bar, wider pages, undo/redo, and the keyboard for most things (`?`
  lists them, and so does Settings): new task or folder, search, the arrows through a page's
  tasks with Enter to open, X to tick and U for urgent, Ctrl/⌘ Enter to add from any field.
  What's opened to be typed in has the cursor already: the search on top of a "where" tree or
  the tags (Enter there picks the lit best match, or makes the tag), the Tags sheet's "New tag".
  In New the chips leave the cursor in the words, and it goes back there once their option
  closes: write, pick the folder by typing its name and Enter, go on writing, Enter adds it. A
  tag picked from a search empties it for the next; × in a search keeps the cursor. (Not on a
  phone: its keyboard would cover what's being picked.)

## Folders and tasks

- A folder page: its card (name, description, colour, pin, who sees it, icon), its folders, a
  lens (who, urgent, tags), three views (**list**, **cards**, **by tag**), its tasks, In stock,
  Done. Its "…" menu holds the rare things: photo, task template, show tasks from other folders,
  move.
- A task page: its path, its card (title, tick, star, photo), chips that open in place (date
  with time, repeat, notify; urgent; who; who sees it; Ongoing; stock; tags; its colour), a note, photos,
  subtasks. Its "…" menu (the chips are already on the page, so not in it): its colour, move, also in other places (one thing in as many folders or tasks as
  wanted: ticked or renamed in one, it is in all, from the moment it's put there; each can be
  taken out of), duplicate (it asks where the copy goes: right here, another folder, or under
  another task), delete.
- **New on top**: a new task goes first in its folder (one done before and added again comes
  back there too; a pasted list keeps its order); a new subtask goes last, after the steps before it.
- **Subtasks** nest without limit; a task shows n/m and unfolds its open ones in a list, and each
  of those unfolds its own the same way, as deep as they go (a level stays folded until opened).
- **Renaming where it is**: a tap on a task or a subtask, in any list, puts the cursor in its
  name, right where the finger was (no box round it: the name stays as it was, with the cursor
  in it, and "Double-tap to enter" under it); Enter keeps it (with Undo), Esc puts it back. A
  second tap straight after the first goes in (a double tap; a double click with a mouse, which
  the hint then says). The first tap waits a beat before it writes the name, so a double tap
  goes straight in with no keyboard coming up between (an iPhone writes at once: it raises its
  keyboard only then); on a computer there's also a › at the row's end. (Among what a search found, a tap goes to it.)
- **Colours**: a folder, a task or a subtask can be any of the six, the soft twin of any of
  them (its own lighter version, right under it in the picker), gray or white, or one of our own
  making: the last dot opens the phone's colour picker, a colour too dark to read on comes back
  lighter, and the last six I made wait in a row under the palette to use again. A task's or subtask's colour is its row wherever it
  shows, and its card on its page; white means none of its own (a plain row, its folder's card).
  It's picked from its "…" menu (so without going in), from the Color chip on its page, or while
  it's written. People keep the six.
- **Adding** understands plain words in English and basic Hebrew (dates, times, repeats,
  `@name`, `#tag`, urgent) and shows what it understood as lit chips. Everything a task can have
  can be set while it's written: its folder, tags, date, who, who sees it, urgent, a note and
  subtasks, and behind an arrow a count to keep stocked, Ongoing, a place in Highlights, a
  colour, photos.
  Enter on a subtask leaves the cursor there for the next. No duplicates: a thing
  already there says so; one ticked off comes back.
- **Pasting a picture** (a screenshot, an image or a picture file copied on the computer) with
  Ctrl/⌘ V puts it on what's on top: the task or folder whose page or "…" menu is open, or the task
  being written in New. The cursor needn't be anywhere; in a row's name, it goes on that row's task.
  Several at once all go on, with one Undo. In a field, copied words are still pasted as words.
- **Tags** with icons, mine to manage in Settings; a folder viewed by tag groups by them (a
  shopping folder gets its aisles this way, sorted automatically from a bilingual catalog).
- **Templates**: a folder can give every new task a day, a reminder, a note and subtasks.
- **Kept stocked**: a task can be counted instead of ticked (have · buy at · urgent at). Above
  its buy-at count it waits under In stock; at it, it's a task to buy (and can be Ongoing, like
  any task).
- **Again?**: things done here before and about due again, as dismissible suggestions.

## Doing things

- **Tick**: pops, strikes, folds away; several fold into one toast with one Undo.
- **Ongoing**: swipe a task right (▷ on hover; the Ongoing chip) and it moves into the folder's
  Ongoing card with a progress bar. Tick there; ticked ones wait as chips until Clear. Swipe
  left takes it out (with a mouse, the × where ▷ was). The card's × empties it in one go: the
  ticked ones cleared, the rest back in their lists, not ticked (one Undo). A subtask goes in the same way (swiped right where it's unfolded, on its
  task's page, or its own Ongoing chip), and it's ongoing inside its task, not the whole folder:
  its task's page has an Ongoing card of its own (out of the list of subtasks, and in the card
  of every task it's under, saying which one it's part of when that's not this one). In the
  folder it stays under its task, marked Ongoing. Clear only takes it out, still ticked under its task. A kept-stocked thing to buy goes in the same way: counted back up there
  (bought), it's done, a chip carrying its count that opens in place; Clear sends it to In stock.
  A folder's card is only for its own tasks: what's ongoing in a folder inside it (or one it
  shows) stays in that folder's list on the page, marked Ongoing, and is in the card on that
  folder's own page. By tag, where the folders are mixed (Shopping), the one card has them all.
- **Dragging** in a list: up and down places it; pulled right it goes under the task above;
  a subtask pulled left comes out. As cards: drag to reorder, rest one on another to nest it.
  Onto a folder, a step of the path or a tab moves it there; a subtask let go on one becomes a
  task of its own in that folder. Near the top of the screen or just above the bar, the page
  scrolls under what's in the hand, whatever it passes over.
- **Repeats**: "every N after it's done" or "on set days" (weekdays, days of the month). Done
  can be counted for today, yesterday or a date; late ones collapse into one. Skip, not today,
  pause. Take turns moves the turn when it's done.
- **Dates** are soft: what's left carries over quietly ("since Tue"), never red.

## The two of us

- **Who sees it**, on a folder and on any task: Ours, Mine (theirs can see and help), Only me
  (sealed with my own key; my person's devices can't read it or tell it exists).
- **Asking**: set Who to my person (or `@hila`). It lands on their Today tagged with my name.
  With "needs my OK", their tick waits for mine (OK / Not yet).
- **On it**: while something I put in Ongoing is open and I'm on that folder, my person's Today
  says so, the folder's tab and my name tag carry a live dot, and their phone hears it once.
  What they add as urgent there reaches me at once. Only for what they can see: on an Only me
  thing, or in a private folder, I'm on it quietly.
- **What we each did**: what my person adds, and what they tick off, reaches my phone with its
  name ("Hila added to Shopping · Milk", "Hila did it · Call the plumber"). Several in a row
  arrive as one ("Hila added 3 to Shopping"); taken back with Undo right away, nothing is said.
  Never an Only me thing.
- **Sticky notes** left for my person on any screen (words, a photo, a drawing); they peel them
  off, or keep them.
- **Thanks** (♡) on what my person did; **done together this week** as one shared number.
- **Our question of the week**: every Sunday one question for both of us, from a bank of a few
  hundred taking turns between light, deep, remembering, plain silly, guessing what the other
  would say, romantic, how this week was, and plans for us ("Where do you think our next vacation
  should be?"), all about us and all open (never "which of us…", whose answer we both know); each of us
  reads it about the other by name ("What does Hila do that always makes you laugh?"). It's on
  Today: I write my answer right on its card (Enter sends, with Undo; a tap on it changes it).
  My person's answer stays closed until mine is in ("Answer to reveal Hila's answer"), then both
  show. Before either of us answers, ↻ gives us another one. Earlier weeks wait behind "The last
  n", where one I missed can still be answered.
- **WhatsApp**: a contact of our own that each of us writes to from our own phone, in English or
  Hebrew; what we write is added here. "Shopping: milk, eggs" goes straight there; otherwise it
  asks with buttons (the folder used last, Only me, More…), and says back the day and time it
  understood. Not answered, it's Only me, in my own To-Do. Settings → WhatsApp connects my phone and
  picks the folders it offers; it's there once the hub has a number: [10 · WhatsApp](10-WHATSAPP.md).
- **Ideas**: a shared list of wishes for the app itself, on a paper tag by the avatar.
- **Live cursors**: on a computer, the pointer is our name tag.

## Notifications

- **Reminders** at the time or before it (with only a day: at my own time of day), "again until
  done" (every hour, every day, or every so many minutes, hours or days), through my own relay,
  sealed end to end. Asked for only when the first one is set.
- **In the app**, what arrives is the thing itself: a task's card with its tick and a clock for
  later; my person's ask in their colour with "I'm on it"; what they added or did, as its card in
  their colour; a note as a sticky. Each kind has its own short sound. It goes by itself, with a flick up, or with its small ×.
- **On the phone**: the task's folder icon on its colour (my person's initial on theirs), the
  buttons that fit (Done · In an hour / Tomorrow · I'm on it · OK), and its card when opened
  out. Reminders due together are each their own notification, to tick, put
  off or swipe away by itself; the phone sounds once for all of them.
- **Our question**: every day at my own time of day, from Sunday until I've answered it, the
  week's question comes to my phone (after Sunday, "Answer to reveal Hila's answer" once they
  have); when my person answers, I hear "Hila answered", with their words if mine is already in,
  or "Answer to reveal Hila's answer".
- Request alerts, on-it alerts, added-and-done alerts and our question can each be turned off. An app-icon
  count where supported.
- Settings says what became of the last one on this device (showed, never arrived, turned away),
  and can send a test.

## Mine to keep

- **Works offline**; every field syncs on its own, so two people editing never overwrite each
  other. Honest sync status on my card in Settings.
- **Devices**: add my own with a code; see them all (each named, when last here) and remove one,
  which then forgets the household the next time it goes online. A **recovery code** brings me back on a brand-new phone.
- **Backup** to a file and restore (adds what's missing, never deletes). Reset this device.
- **Go back in time**: pick a moment, see what has gone or changed since, and bring back what's
  gone, or put it all back as it was. What was added since stays; there's an Undo.
- **Off-site copy**: every night a private repository of ours takes everything the hub holds,
  still sealed. With it and our recovery codes a lost hub is set up again, or the copy is opened
  with no hub at all. Settings says when it last ran. A phone that outlives the hub's storage
  fills it again by itself. How: [08 · Not losing it](08-BACKUP.md).
- **Claude**: Claude (Desktop or Code, on my computer) can read our folders and tasks and do
  anything a person does with them (not Settings), through a connector paired as one of my
  devices. Same privacy as my phone. Its last run of changes (or the last few) is taken back at
  once from Settings → Devices (**Undo them**, **Undo from here**), or by asking it. How:
  [09 · Claude](09-CLAUDE.md).
- **Read only for an AI agent**: *Add a device* → **Read only** makes a code for the connector
  that lets an agent look and change nothing: it is offered only the tools that read, and its
  copy refuses every write. Settings → Devices marks it *Read only*; the app won't take such a
  code. How: [09 · Claude](09-CLAUDE.md#read-only).
- **Updates**: a toast when a newer version is ready; Check for updates in Settings.
- Settings also holds: name and colour, sounds, 12/24-hour clock, week start, when day-only
  reminders come.

## Deliberately not included

Points, streaks and leaderboards · AI chatbots inside the app (Claude works from outside, through its connector) · ads, analytics or sponsored items · accounts,
emails or passwords · location tracking · red "overdue" · amounts on items (what you type is the
name).
