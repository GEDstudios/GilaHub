# 09 · Claude

Claude can read our folders and tasks and change them: look over what's overdue, plan a week,
split a big task into subtasks, move things, tick them off. It works from outside the app,
through a **connector** (an MCP server) that runs on your own computer, beside Claude Desktop or
Claude Code. There is nothing about it inside the app.

## Why on my computer

The relay only ever holds sealed blobs, and that stays true. The connector is **one more device of
mine**: it joins with an *Add a device* code, keeps its keys in `~/.gila-hub/` (readable only by
you), syncs over the relay like a phone, and opens what it receives on the computer. So it sees
what my phone sees, ours and my private things, and never my person's private things.

What Claude reads goes to Claude, as anything you show it does. A connector hosted on the relay
(so Claude on the phone could use it too) would need the household key on the server, and the
relay could then read everything: not done, on purpose.

## Setting it up (once)

1. On the computer: a checkout of this repository, Node 20 or newer, then
   ```bash
   npm ci && npm run mcp:build
   ```
2. In the app: Settings → my card → **Devices** → **Add a device**. Keep the code on screen.
3. Pair, with the address the app is served from (the relay):
   ```bash
   node mcp/dist/gila-mcp.mjs pair https://<our-hub-address> K7QM-2XPA
   ```
   It says who it joined as and how many folders and tasks it has.
4. Tell Claude about it.
   - **Claude Desktop**: Settings → Developer → Edit Config, and add to `claude_desktop_config.json`:
     ```json
     { "mcpServers": { "gila-hub": { "command": "node", "args": ["/full/path/to/GilaHub/mcp/dist/gila-mcp.mjs"] } } }
     ```
     then restart Claude Desktop.
   - **Claude Code**: `claude mcp add gila-hub -s user -- node /full/path/to/GilaHub/mcp/dist/gila-mcp.mjs`

`node mcp/dist/gila-mcp.mjs status` says whether it still syncs (and *read only*, if it is). To take it away: Settings →
**Devices**, and remove *Claude on <your computer>*. It forgets its keys and stops the next time it
connects.

## What Claude can do

| Tool | |
|---|---|
| `household` | Who's in it, who Claude acts as, today's date |
| `list_folders` | Every folder, nested, with open and done counts |
| `list_tasks` | Filter by folder (and the ones inside it), open/done, due before/after, undated, whose, urgent, words |
| `get_task` | One task with its subtasks and history |
| `add_task`, `update_task` | Title, notes, due day and time, reminder, notify again until done (on set days, or every so many minutes), repeat, urgent, colour, whose, tags, privacy |
| `complete_task`, `move_task`, `delete_task`, `set_task_privacy`, `create_folder` | As in the app |
| `update_folder`, `delete_folder`, `set_folder_template`, `show_folder_in` | Rename, recolour, icon, archive, privacy, nest, reorder, view; delete; how new tasks start; show another folder's tasks |
| `reorder_task`, `duplicate_task`, `also_in`, `remove_copy` | Order, copies, the same task in two places |
| `snooze_task`, `set_ongoing`, `set_stock`, `answer_request`, `clear_done`, `add_shopping` | Put off / later / skip, Ongoing, kept stocked, OK or Not yet, Clear, things to buy |
| `list_tags`, `edit_tag` | Our tags: make, rename, delete |
| `undo` | Takes back Claude's last change (again to go further) |
| `my_runs`, `undo_last_run` | Claude's runs of changes; take back the last one (or several) at once |

| `star`, `thank` | My Highlights (☆ on a task or folder); a ♡ for what my person did |

It works as New and a tick do in the app: a task added to a folder with a task template starts
from it (what Claude says wins; `use_template: false` skips it), and moving one into such a folder
can take it on (`apply_template`). My person hears what Claude does as they'd hear it from me: an
ask ("Guy asks"), their ask done ("Guy did it", "OK?"), "not yet", and what's added and ticked
(gathered into one note as the app does). `list_tasks` finds by tag, Ongoing, stars, asks between
us, and what's been cleared.

Not included: Settings (people, notifications, devices, backups), how my bar and Today are
arranged (pins, saved filters, Edit Today), sticky notes, photos and ideas, and the "urgent while
you're on it" ping (it needs the app open on that folder).

## Read only

For an agent that should look and never change anything (Claude, or any agent that speaks MCP):
in step 2, after **Add a device**, pick **Read only** at the top. The sheet then shows the whole
command to run, with the code in it, and a **Copy** button. Pair with it as above.

- The connector then offers only `household`, `list_folders`, `list_tasks`, `get_task` and
  `list_tags`, and answers any other tool with "Read only". `household` says `read_only: true`.
- Below the tools, its copy of the hub refuses every write (`Store.readOnly`), so nothing it does
  reaches the relay: it puts no reminders there and tells my person nothing. What we change still
  comes to it.
- It sees what my phone sees: ours and my private things, never my person's.
- Settings → **Devices** lists it as *Claude on <computer>* · **Read only**. Remove it there as any
  device. A phone that is given a read-only code is turned away: it's for the connector only.
- To let it change things, remove it and pair again with an **Everything** code.

What it guards against: an agent that reaches Gila Hub only through the connector. It is said in
the sealed code, so the agent can't widen it from there. It isn't a separate key: the connector
still holds ours, in `~/.gila-hub/`, as every device does. An agent that can also run commands on
that computer and read that file could get around it; for such an agent, keep the folder out of
its reach.

## Taking back a run of changes

A **run** is a stretch of Claude's work with no pause of half an hour or more between two of its
changes. It isn't a time limit: an afternoon of steady work is one run. A long pause only splits
it, and you can take back from any recent run on, which takes that run and every one after it.

- Ask Claude: `undo_last_run` (the last run), `undo_last_run` with `runs: 3` (the last three),
  `my_runs` to see them.
- In the app: Settings → **Devices**. Claude's row lists its last three runs ("Last changed 12
  things · 20 min ago", "Before that …"), with **Undo them** and **Undo from here**.

What Claude made goes, what it deleted comes back, what it changed is as it was. Anything either
of us changed since stays as we left it, and so does anything we put inside something Claude made
(it keeps its folder or task, too). It reads the log, so it needs the hub online. The toast's Undo
puts it all back.

How (`Hub.runs`, `Hub.runSince`, `Hub.revertRun`): every field carries the clock of the device that wrote it,
so the fields still standing from Claude's device are its changes; the log read up to just before
the run says what they were. Claude's own undos are signed apart (its device id + `-u`), and a run
taken back is marked on my member record (`takenBack`), so the next run starts after it.

Every change goes through the Hub, the same methods the app's screens call, so privacy, twins and
the log hold, and it reaches both phones at once. In the app it reads as mine.

## Good to know

- Claude acts as me. Its changes show as mine, and Hila sees them as from me.
- A reminder Claude sets is put on the relay as soon as it's made, so it comes on time with no app
  opened (the app's own reminder code, run on the computer).
- The connector syncs while Claude runs it. Offline, a change waits on the computer and goes the
  next time.
