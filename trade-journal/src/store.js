import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// OneDrive and antivirus can hold the file for a moment, which makes rename fail on Windows.
async function replaceFile(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (err) {
      if (attempt >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      await sleep(50 * (attempt + 1));
    }
  }
}

/** Keeps one JSON value in memory and on disk. */
async function openJson(file, initial) {
  let value = initial;
  try {
    value = JSON.parse(await readFile(file, 'utf8'));
  } catch (err) {
    // A damaged file must never be mistaken for an empty one and overwritten.
    if (err.code !== 'ENOENT') throw new Error(`Cannot read ${file}: ${err.message}`);
  }

  let queue = Promise.resolve();
  return {
    get: () => structuredClone(value),
    // Runs changes one at a time. Memory is updated only after the file is safely written.
    change(fn) {
      const run = queue.then(async () => {
        const { next, result } = fn(value);
        if (next) {
          await writeFile(`${file}.tmp`, JSON.stringify(next, null, 2));
          await replaceFile(`${file}.tmp`, file);
          value = next;
        }
        return result;
      });
      queue = run.catch(() => {});
      return run;
    },
    idle: () => queue,
  };
}

export async function openFileStore(dir) {
  await mkdir(dir, { recursive: true });
  const trades = await openJson(path.join(dir, 'trades.json'), []);
  const settings = await openJson(path.join(dir, 'settings.json'), null);
  const log = await openJson(path.join(dir, 'log.json'), []);

  return {
    list: async () => trades.get(),
    insert: (trade) => trades.change((all) => ({ next: [...all, trade], result: trade })),
    /** Resolves to { before, after }, or null if there is no such trade. */
    update: (id, fields) =>
      trades.change((all) => {
        const before = all.find((t) => t.id === id);
        if (!before) return { result: null };
        const after = { ...before, ...fields };
        return { next: all.map((t) => (t.id === id ? after : t)), result: { before, after } };
      }),
    /** Resolves to the deleted trade, or null if there is no such trade. */
    remove: (id) =>
      trades.change((all) => {
        const old = all.find((t) => t.id === id);
        return old ? { next: all.filter((t) => t !== old), result: old } : { result: null };
      }),
    addLog: (entry) => log.change((all) => ({ next: [...all, entry] })),
    /** Newest first. */
    listLog: async (limit) => log.get().slice(-limit).reverse(),
    getSettings: async () => settings.get(),
    saveSettings: (next) => settings.change(() => ({ next })),
    close: () => Promise.all([trades.idle(), settings.idle(), log.idle()]),
  };
}

export async function openMongoStore(uri) {
  const { MongoClient } = await import('mongodb');
  const client = await new MongoClient(uri, { serverSelectionTimeoutMS: 15000 }).connect();
  const db = client.db('trade_journal');
  const trades = db.collection('trades');
  const settings = db.collection('settings');
  const log = db.collection('log');
  const plain = (doc) => {
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return rest;
  };
  return {
    list: async () => (await trades.find().toArray()).map(plain),
    insert: async (trade) => {
      await trades.insertOne({ _id: trade.id, ...trade });
      return trade;
    },
    update: async (id, fields) => {
      const before = plain(await trades.findOneAndUpdate({ _id: id }, { $set: fields }, { returnDocument: 'before' }));
      return before && { before, after: { ...before, ...fields } };
    },
    remove: async (id) => plain(await trades.findOneAndDelete({ _id: id })),
    addLog: async (entry) => {
      await log.insertOne({ ...entry });
    },
    listLog: async (limit) => (await log.find().sort({ at: -1, _id: -1 }).limit(limit).toArray()).map(plain),
    getSettings: async () => plain(await settings.findOne({ _id: 'app' })),
    saveSettings: async (next) => {
      await settings.replaceOne({ _id: 'app' }, next, { upsert: true });
    },
    close: () => client.close(),
  };
}
