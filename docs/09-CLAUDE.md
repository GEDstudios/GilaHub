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

`node mcp/dist/gila-mcp.mjs status` says whether it still syncs. To take it away: Settings →
**Devices**, and remove *Claude on <your computer>*. It forgets its keys and stops the next time it
connects.

## What Claude can do

| Tool | |
|---|---|
| `household` | Who's in it, who Claude acts as, today's date |
| `list_folders` | Every folder, nested, with open and done counts |
| `list_tasks` | Filter by folder (and the ones inside it), open/done, due before/after, undated, whose, urgent, words |
| `get_task` | One task with its subtasks and history |
| `add_task`, `update_task` | Title, notes, due day and time, reminder, repeat, urgent, whose, tags, privacy |
| `complete_task`, `move_task`, `delete_task`, `set_task_privacy`, `create_folder` | As in the app |
| `update_folder`, `delete_folder`, `set_folder_template`, `show_folder_in` | Rename, recolour, icon, archive, privacy, nest, reorder, view; delete; how new tasks start; show another folder's tasks |
| `reorder_task`, `duplicate_task`, `also_in`, `remove_copy` | Order, copies, the same task in two places |
| `snooze_task`, `set_ongoing`, `set_stock`, `answer_request`, `clear_done`, `add_shopping` | Put off / later / skip, Ongoing, kept stocked, OK or Not yet, Clear, things to buy |
| `list_tags`, `edit_tag` | Our tags: make, rename, delete |
| `undo` | Takes back Claude's last change (again to go further) |
| `undo_last_run` | Takes back everything of Claude's last run at once |

Everything a person does with tasks and folders, then; not Settings (names, colours of people,
notifications, devices, backups), and not sticky notes, photos or ideas.

## Taking back a run of changes

A **run** is what Claude changed until it was quiet for 15 minutes. If a run went wrong, take it
all back at once: ask Claude (`undo_last_run`), or in the app, Settings → **Devices**, where
Claude's row says what it last changed, with **Undo them**. What Claude made goes, what it deleted
comes back, what it changed is as it was; anything either of us changed since stays as we left it.
It reads the log, so it needs the hub online. The toast's Undo puts the run back.

How (`Hub.lastRun`, `Hub.revertRun`): every field carries the clock of the device that wrote it,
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
