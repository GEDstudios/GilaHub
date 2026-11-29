# 08 · Not losing it

What protects what we keep in Gila Hub, what each protection is for, and what to do on the day
something goes wrong.

| If this happens | This brings it back |
|---|---|
| A phone is lost or reset | Every other device, and the hub: pair the new one with a code. |
| Every device is lost | A **recovery code** (each of us makes our own: Settings → Your data). |
| Something was deleted or scrambled, by a slip or by a bug, and it synced everywhere | **Go back in time** (Settings → Your data). |
| The hub's storage is wiped, but a phone survives | Nothing to do: the phone fills it again by itself. |
| The hub is gone for good (the Cloudflare account, the worker) | The **off-site copy**, put into a new hub, and our recovery codes. |
| Cloudflare is gone and there is no new hub | The off-site copy opened on a computer with a recovery code. |

Two things nothing replaces: **each of us needs a recovery code**, kept somewhere that isn't a
phone (a password manager, paper), and the off-site copy has to have been set up beforehand.

## Go back in time

Settings → Your data → **Go back in time**. Pick a moment before things went wrong and the app
shows what has gone and what has changed since. Then either:

- **Bring back what's gone**: everything deleted since is here again, as it last was.
- **Put it all back as it was**: also sets back everything that changed since.

Nothing added since is taken away, and there is an Undo. It reaches the things we made (tasks,
folders, notes, photos, tags, history), not who we are or how each of us set the app up. I can
only bring back what I could see then and can still see now: what my person has made "Only me"
since is theirs to bring back.

It works because the hub never rewrites what it was sent; it only adds. The app reads that log
back (still sealed, opened on the phone) up to the moment picked. It needs the hub online.

## The off-site copy

A copy of everything the hub holds, taken every night by a place that isn't Cloudflare: a private
GitHub repository of ours. What it takes is what the hub has: sealed entries, which nobody can
read without a recovery code. GitHub never sees a key.

### Set it up (once, about five minutes)

1. On GitHub, make a **new private repository** (say `gila-hub-backup`). Private matters: the
   copy is sealed, but when and how much we write is nobody's business.
2. In it, add a file named `.github/workflows/backup.yml` with the contents of
   [`docs/backup/backup.yml`](backup/backup.yml).
3. In the app: Settings → Your data → **Off-site copy** → Turn it on. It shows three values.
4. In the new repository: Settings → Secrets and variables → Actions → New repository secret.
   Add the three, named exactly `GILA_HUB_URL`, `GILA_HOUSEHOLD_ID` and `GILA_BACKUP_TOKEN`.
5. Actions → Nightly copy → **Run workflow**. A minute later the repository has a `copy/` folder,
   and the app says "Last copy: just now".
6. Make sure each of us has a recovery code. Codes made before the copy was turned on are picked
   up the next time that person opens the app.

From then on it runs by itself every night. If a night fails, GitHub emails whoever owns the
repository; and when there is something new and nothing has been copied for three days, the line
under Off-site copy says so.

The key (`GILA_BACKUP_TOKEN`) can read the sealed log and do nothing else: not write, not see
who is online, not send a notification. It is shown once. Lost or leaked? Off-site copy → Make a
new key, and replace the secret; the old one stops working.

### What is in it

```
copy/manifest.json      which household, how far the copy goes, when it was taken
copy/ops/000000.jsonl   the hub's log, in order, 2000 entries a file; each entry sealed
copy/recovery.json      our keys, sealed with our recovery codes (one each)
```

`npm run backup:check -- <copy dir>` says whether a copy is whole.

## The day the hub is gone

With the copy and the recovery codes, on any computer with Node 22:

1. Clone this repository and the backup repository. `npm install` here.
2. Make a new Cloudflare account (free) and deploy as the README says. That gives a new address.
3. Put the copy in:
   `npm run backup:restore -- ../gila-hub-backup/copy https://gila-hub.<new>.workers.dev`
4. On a new device open that address, install it, choose **Recover my account** and type the
   recovery code. Each of us does this with our own code: mine brings back what we share and
   what is mine alone.
5. Turn the off-site copy on again (new key), with the new address in `GILA_HUB_URL`.

What is lost: whatever was written after the last nightly copy. If a phone with the app
survived, open the old app, download a backup (Settings → Your data), and restore that file in
the new one: then nothing is lost.

A copy only goes into a hub that holds nothing for this household yet; one in use refuses it.

### With no hub at all

```
npm install
npm run backup:open -- ../gila-hub-backup/copy
```

It asks for a recovery code and writes that person's backup file: plain JSON, readable as it is,
and what "Restore from a backup" takes in any Gila Hub. It is no longer sealed, so keep it
somewhere safe.

## How it holds together

- **The log only grows.** No app bug can take the past away; only losing the hub can, and that is
  what the copy is for.
- **Which log is this?** The hub names its log (`epoch`) with every page it sends. A device that
  meets another log than the one it knew (the hub was wiped, or put back from a copy) reads it
  from the start and then sends everything it holds, each thing whole, with the clocks it already
  had (`Store.reseed`). So a surviving phone tops a restored hub up with what the nightly copy
  missed, and fills an empty one completely.
- **Putting a copy back** (`import` on the relay) lets nobody in until the whole log is there,
  then lets our devices in by the same hash as before.
- The relay keeps track of which recovery copies are this household's, so the off-site copy can
  take exactly those.

Code: `src/core/replay.ts` (the past, read back), `src/core/hub/rewind.ts` (put back),
`src/core/offline.ts` (a copy opened with no hub), `scripts/backup.mjs`, `worker/household.ts`
(`export`, `import`, `backup`).
