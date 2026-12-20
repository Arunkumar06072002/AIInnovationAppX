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

  return {
    list: async () => trades.get(),
    insert: (trade) => trades.change((all) => ({ next: [...all, trade], result: trade })),
    update: (id, fields) =>
      trades.change((all) => {
        const old = all.find((t) => t.id === id);
        if (!old) return { result: null };
        const updated = { ...old, ...fields };
        return { next: all.map((t) => (t.id === id ? updated : t)), result: updated };
      }),
    remove: (id) =>
      trades.change((all) =>
        all.some((t) => t.id === id)
          ? { next: all.filter((t) => t.id !== id), result: true }
          : { result: false },
      ),
    getSettings: async () => settings.get(),
    saveSettings: (next) => settings.change(() => ({ next })),
    close: () => Promise.all([trades.idle(), settings.idle()]),
  };
}

export async function openMongoStore(uri) {
  const { MongoClient } = await import('mongodb');
  const client = await new MongoClient(uri, { serverSelectionTimeoutMS: 15000 }).connect();
  const db = client.db('trade_journal');
  const trades = db.collection('trades');
  const settings = db.collection('settings');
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
    update: async (id, fields) =>
      plain(await trades.findOneAndUpdate({ _id: id }, { $set: fields }, { returnDocument: 'after' })),
    remove: async (id) => (await trades.deleteOne({ _id: id })).deletedCount === 1,
    getSettings: async () => plain(await settings.findOne({ _id: 'app' })),
    saveSettings: async (next) => {
      await settings.replaceOne({ _id: 'app' }, next, { upsert: true });
    },
    close: () => client.close(),
  };
}
