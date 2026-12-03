import { createInterface } from 'node:readline';
import { caughtUp, dataPath, open, pair, pairedReadOnly, sent, type Device } from './device';
import { TOOLS, toolsFor } from './tools';
import { reminderSync } from './reminders';
import { news, type News } from './news';
import type { ReminderSync } from '../src/app/reminders';

/**
 * Gila Hub for Claude: a Model Context Protocol server on stdio, for Claude Desktop or Claude Code
 * on this computer. It is one more device of mine (paired with an "Add my device" code), so the
 * relay still only ever sees sealed blobs; the keys stay in ~/.gila-hub.
 *
 *   gila-mcp pair <relay-url> <code>    join, once
 *   gila-mcp                            serve (what Claude runs)
 *   gila-mcp status                     who this is, and whether it syncs
 *
 * Paired with a read-only code, it offers only the tools that read, refuses the rest, and its store
 * refuses every write: an AI agent can look and never change anything.
 *
 * The protocol is small (initialize, tools/list, tools/call), so it's spoken here by hand: no
 * dependency to install on the computer that runs it. stdout is the protocol's; logs go to stderr.
 */

const log = (...a: unknown[]) => console.error('[gila-mcp]', ...a);
const VERSION = '1';

async function serve(): Promise<void> {
  let device: Device | null = null;
  let reminders: ReminderSync | null = null;
  let tell: News | null = null;
  let failed: string | null = null;
  // Known from the saved session at once: the tool list is asked for before the hub has caught up.
  const readOnly = pairedReadOnly().catch(() => false);
  const ready = open()
    .then(async (d) => {
      device = d;
      await caughtUp(d);
      // A reader puts nothing on the relay and has nothing to tell my person.
      if (!d.session.readOnly) {
        reminders = reminderSync(d);
        tell = news(d);
      }
      log(`ready as ${d.hub.me()?.name ?? d.session.memberId}${d.session.readOnly ? ', read only' : ''}, sync ${d.sync.status}`);
    })
    .catch((e: Error) => {
      failed = e.message;
      log(failed);
    });

  const write = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);
  const reply = (id: unknown, result: unknown) => write({ jsonrpc: '2.0', id, result });
  const fail = (id: unknown, code: number, message: string) => write({ jsonrpc: '2.0', id, error: { code, message } });

  async function handle(msg: { id?: unknown; method?: string; params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string } }) {
    const { id, method, params } = msg;
    if (id === undefined) return; // a notification: nothing to answer
    switch (method) {
      case 'initialize':
        return reply(id, {
          protocolVersion: params?.protocolVersion ?? '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'gila-hub', version: VERSION },
          instructions: (await readOnly)
            ? "Gila Hub is a shared to-do app for a household of two. This connection is read only: you can look at folders, tasks, their history and tags, and change nothing. Call `household` first to learn whose view this is and today's date. Ids come from list_folders and list_tasks. If asked to change something, say what you would change, for a person to do in the app."
            : "Gila Hub is a shared to-do app for a household of two. Call `household` first to learn who you act as and today's date. Ids come from list_folders and list_tasks. A task's repeat makes the task itself come back; notify_again repeats only its notification until it's done (what people usually mean by \"remind me every Monday\"). Every change syncs to both people's phones at once; say what you changed, and use `undo` if asked to take it back. Never guess an id.",
        });
      case 'ping':
        return reply(id, {});
      case 'tools/list':
        return reply(id, { tools: toolsFor(await readOnly).map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
      case 'tools/call': {
        const tool = TOOLS.find((t) => t.name === params?.name);
        if (!tool) return fail(id, -32602, `Unknown tool ${params?.name}`);
        if ((await readOnly) && !toolsFor(true).includes(tool))
          return reply(id, { isError: true, content: [{ type: 'text', text: `Read only: ${tool.name} changes things, and this connection may only look. A person can do it in the app.` }] });
        await ready;
        const d = device as Device | null;
        if (!d) return reply(id, { isError: true, content: [{ type: 'text', text: failed ?? 'Gila Hub did not start.' }] });
        try {
          let result = await tool.run(d.hub, params?.arguments ?? {}, { session: d.session, news: tell ?? undefined });
          if (tool.writes) {
            const ok = await sent(d);
            // Its reminders, on the relay now: they come on time with no app opened.
            await reminders?.run();
            if (!ok) result = { ...(result as object), sync: 'Saved here; not yet on the relay (offline?). It goes the next time this runs.' };
          }
          return reply(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 1) }] });
        } catch (e) {
          return reply(id, { isError: true, content: [{ type: 'text', text: (e as Error).message }] });
        }
      }
      default:
        return fail(id, -32601, `Method not found: ${method}`);
    }
  }

  // One at a time, in order: a change and the read after it never cross.
  let chain = Promise.resolve();
  createInterface({ input: process.stdin }).on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return fail(null, -32700, 'Parse error');
    }
    chain = chain.then(async () => void (await handle(msg))).catch((e) => log(e));
  });
  process.stdin.on('end', async () => {
    await chain;
    const d = device as Device | null;
    if (d) {
      // What my person hasn't heard yet goes now, before this stops.
      await (tell as News | null)?.flush();
      await sent(d, 3000);
      d.sync.stop();
    }
    process.exit(0);
  });
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'pair') {
    const [relay, code] = rest;
    if (!relay || !code) throw new Error('Usage: gila-mcp pair <relay-url> <code>   (the code: Settings → Add my device, in the app)');
    const s = await pair(relay, code);
    const d = await open();
    await caughtUp(d);
    console.log(`Paired as ${d.hub.me()?.name ?? s.memberId}${s.readOnly ? ', read only' : ''}: ${d.hub.lists().length} folders, ${d.store.all('item').length} tasks. Saved in ${dataPath()}.`);
    d.sync.stop();
    process.exit(0);
  }
  if (cmd === 'status') {
    const d = await open();
    await caughtUp(d, 10_000);
    console.log(`${d.hub.me()?.name ?? d.session.memberId} on ${d.session.apiBase}${d.session.readOnly ? ' (read only)' : ''}: sync ${d.sync.status}, ${d.hub.lists().length} folders, ${d.store.all('item').length} tasks.`);
    d.sync.stop();
    process.exit(0);
  }
  if (cmd && cmd !== 'serve') throw new Error(`Unknown command ${cmd}. Commands: pair, status, serve.`);
  await serve();
}

main().catch((e) => {
  log((e as Error).message);
  process.exit(1);
});
