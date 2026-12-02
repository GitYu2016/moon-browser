import { createHash, randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const csvLine = values => values.map(value => {
  const text = value ?? '';
  const safe = /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}).join(',') + '\r\n';

export class CollectionError extends Error {
  constructor(code, message) { super(message); this.name = 'MoonCollectionError'; this.code = code; }
}

function syncDirectory(directory) {
  const fd = openSync(directory, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function publish(directory, name, chunks) {
  const path = join(directory, name);
  // A crash can leave a temporary file. The next writer holds the database's exclusive write turn.
  const pending = join(directory, `.${name}.partial`);
  const hash = createHash('sha256');
  let bytes = 0;
  try { unlinkSync(pending); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const fd = openSync(pending, 'wx', 0o600);
  try {
    for (const chunk of chunks) {
      writeFileSync(fd, chunk);
      hash.update(chunk);
      bytes += Buffer.byteLength(chunk);
    }
    fsyncSync(fd);
  } finally { closeSync(fd); }
  renameSync(pending, path);
  return { name, bytes, sha256: hash.digest('hex') };
}

export class CollectionStore {
  static async open(directory, binding, config) {
    let DatabaseSync;
    try { ({ DatabaseSync } = await import('node:sqlite')); }
    catch { throw new CollectionError('SQLITE_UNAVAILABLE', 'Moon collection requires Node.js 22.13 or newer with node:sqlite.'); }
    const path = join(directory, 'checkpoint.sqlite');
    try { closeSync(openSync(path, 'wx', 0o600)); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    const info = lstatSync(path);
    if (!info.isFile() || info.nlink !== 1 || info.mode & 0o077 || info.uid !== process.getuid()) {
      throw new CollectionError('CHECKPOINT_UNSAFE', 'Moon collection requires a private, owned checkpoint file.');
    }
    const db = new DatabaseSync(path);
    try { return new CollectionStore(db, directory, binding, config); }
    catch (error) { db.close(); throw error; }
  }

  constructor(db, directory, binding, config) {
    this.db = db;
    this.directory = directory;
    this.config = config;
    this.binding = binding;
    this.runId = randomUUID();
    this.header = csvLine(['sourceUrl', ...config.columns.map(column => column.name)]);
    this.db.exec('PRAGMA busy_timeout = 1000; PRAGMA synchronous = FULL;');
    this.transaction(() => {
      db.exec(`CREATE TABLE IF NOT EXISTS collection (id INTEGER PRIMARY KEY CHECK(id = 1),
        binding TEXT NOT NULL, run_id TEXT NOT NULL, pages INTEGER NOT NULL DEFAULT 0,
        records INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL, finished TEXT);
        CREATE TABLE IF NOT EXISTS frontier (part INTEGER PRIMARY KEY, next TEXT, ordinal INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS visited (part INTEGER, url TEXT, PRIMARY KEY(part, url));
        CREATE TABLE IF NOT EXISTS pool (handle TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS records (key TEXT PRIMARY KEY, part INTEGER NOT NULL, ordinal INTEGER NOT NULL,
          position INTEGER NOT NULL, jsonl TEXT NOT NULL, csv TEXT NOT NULL, bytes INTEGER NOT NULL);`);
      const identity = JSON.stringify(binding);
      const state = db.prepare('SELECT binding FROM collection').get();
      if (!state) {
        db.prepare('INSERT INTO collection (id, binding, run_id, bytes) VALUES (1, ?, ?, ?)')
          .run(identity, this.runId, Buffer.byteLength(this.header));
        const add = db.prepare('INSERT INTO frontier (part, next) VALUES (?, ?)');
        config.starts.forEach((url, part) => add.run(part, url));
      } else {
        if (state.binding !== identity) throw new CollectionError('CHECKPOINT_MISMATCH', 'Checkpoint belongs to a different task, Workspace, Profile or collection configuration.');
        db.prepare('UPDATE collection SET run_id = ? WHERE id = 1').run(this.runId);
      }
    });
  }

  transaction(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  state() {
    const state = this.db.prepare('SELECT * FROM collection WHERE id = 1').get();
    if (state.run_id !== this.runId) throw new CollectionError('CHECKPOINT_REPLACED', 'A newer run owns this collection checkpoint.');
    return state;
  }

  frontier() { return this.db.prepare('SELECT * FROM frontier WHERE next IS NOT NULL ORDER BY ordinal, part').all(); }
  handles() { return new Set(this.db.prepare('SELECT handle FROM pool').all().map(row => row.handle)); }
  addHandle(handle) {
    this.transaction(() => {
      this.state();
      this.db.prepare('INSERT OR IGNORE INTO pool VALUES (?)').run(handle);
    });
  }

  commit(visit, { rows, url, next }) {
    this.transaction(() => {
      let { pages, records, bytes } = this.state();
      const { part, ordinal } = visit;
      const current = this.db.prepare('SELECT * FROM frontier WHERE part = ?').get(part);
      if (current.next !== visit.next || current.ordinal !== ordinal) {
        throw new CollectionError('CHECKPOINT_REPLACED', 'Pagination cursor changed before commit.');
      }
      const seen = this.db.prepare('SELECT 1 FROM visited WHERE part = ? AND url = ?');
      const mark = this.db.prepare('INSERT INTO visited VALUES (?, ?)');
      for (const visited of new Set([visit.next, url])) {
        if (seen.get(part, visited)) throw new CollectionError('PAGE_LOOP', 'Pagination redirected to a page already collected.');
        mark.run(part, visited);
      }
      if (next && seen.get(part, next)) throw new CollectionError('PAGE_LOOP', 'Pagination linked to a page already collected.');

      const find = this.db.prepare('SELECT part, ordinal, bytes FROM records WHERE key = ?');
      const save = this.db.prepare('INSERT OR REPLACE INTO records VALUES (?, ?, ?, ?, ?, ?, ?)');
      rows.forEach((values, position) => {
        const key = values[this.config.keyIndex];
        const previous = find.get(key);
        // The earliest partition/page wins regardless of worker count or completion order.
        if (previous && (previous.part < part || previous.part === part && previous.ordinal <= ordinal)) return;
        const row = { sourceUrl: url };
        this.config.columns.forEach(({ name }, index) => { row[name] = values[index]; });
        const jsonl = JSON.stringify(row) + '\n';
        const csv = csvLine([url, ...values]);
        const size = Buffer.byteLength(jsonl) + Buffer.byteLength(csv);
        bytes += size - (previous?.bytes ?? 0);
        if (!previous) records++;
        save.run(key, part, ordinal, position, jsonl, csv, size);
      });
      if (records > this.config.maxRecords || bytes > this.config.maxBytes) {
        throw new CollectionError('OUTPUT_LIMIT', 'This page would exceed the record or output byte budget. The page was not committed.');
      }
      this.db.prepare('UPDATE frontier SET next = ?, ordinal = ordinal + 1 WHERE part = ?').run(next, part);
      this.db.prepare('UPDATE collection SET pages = ?, records = ?, bytes = ? WHERE id = 1').run(++pages, records, bytes);
    });
  }

  finish() {
    return this.transaction(() => {
      const state = this.state();
      if (this.frontier().length) throw new Error('Cannot publish an incomplete Moon collection.');
      const data = this.db.prepare('SELECT jsonl, csv FROM records ORDER BY part, ordinal, position');
      const lines = function* (key) { for (const row of data.iterate()) yield row[key]; };
      // On restart after an interrupted export, rebuild both files and publish the marker last.
      if (state.finished) {
        const previous = JSON.parse(state.finished);
        const marker = JSON.stringify(previous, null, 2) + '\n';
        const valid = (name, bytes, check) => {
          const path = join(this.directory, name);
          try {
            const info = lstatSync(path);
            return info.isFile() && info.size === bytes && check(readFileSync(path));
          } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
        };
        if (valid('complete.json', Buffer.byteLength(marker), content => content.toString() === marker) &&
            Object.values(previous.files).every(({ name, bytes, sha256 }) =>
              valid(name, bytes, content => createHash('sha256').update(content).digest('hex') === sha256))) {
          return previous;
        }
      }
      try { unlinkSync(join(this.directory, 'complete.json')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      syncDirectory(this.directory);
      const jsonl = publish(this.directory, 'records.jsonl', lines('jsonl'));
      const header = this.header;
      const csv = publish(this.directory, 'records.csv', (function* () { yield header; yield* lines('csv'); })());
      if (jsonl.bytes + csv.bytes !== state.bytes) throw new Error('Moon collection output byte count mismatch.');
      syncDirectory(this.directory);
      const result = { ...this.binding, pages: state.pages, records: state.records, files: { jsonl, csv } };
      publish(this.directory, 'complete.json', [JSON.stringify(result, null, 2) + '\n']);
      syncDirectory(this.directory);
      this.db.prepare('UPDATE collection SET finished = ? WHERE id = 1').run(JSON.stringify(result));
      return result;
    });
  }

  close() { this.db.close(); }
}
