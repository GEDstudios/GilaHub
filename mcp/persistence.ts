import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { MemoryPersistence, type Commit } from '../src/core/db';

/**
 * The app's storage contract, kept in one JSON file: this device's IndexedDB. Written whole
 * after each commit (a household is small) through a temp file, so a crash never leaves half of it.
 */
export class FilePersistence extends MemoryPersistence {
  private constructor(private readonly path: string) {
    super();
  }

  static open(path: string): FilePersistence {
    const p = new FilePersistence(path);
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as { entities: [string, never][]; outbox: [string, never][]; meta: [string, unknown][] };
      p.entities = new Map(raw.entities);
      p.outbox = new Map(raw.outbox);
      p.meta = new Map(raw.meta);
    } catch {
      /* nothing yet */
    }
    return p;
  }

  async commit(c: Commit): Promise<void> {
    await super.commit(c);
    this.save();
  }

  async wipe(): Promise<void> {
    await super.wipe();
    this.save();
  }

  private save(): void {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify({ entities: [...this.entities], outbox: [...this.outbox], meta: [...this.meta] }), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
