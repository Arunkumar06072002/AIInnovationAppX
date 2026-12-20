import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import ExcelJS from 'exceljs';
import { groupBy, summarize } from '../public/calc.js';
import { createApp } from '../src/app.js';
import { createAuth } from '../src/auth.js';
import { createResetSender } from '../src/mail.js';
import { openFileStore, openMongoStore } from '../src/store.js';

const PIN = '1357';
let dir, server, base, cookie;
const links = [];

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'tj-'));
  const store = await openFileStore(dir);
  const auth = await createAuth(store, {
    defaultPin: PIN,
    publicUrl: 'http://journal.test',
    sendResetLink: async (link) => { links.push(link); return 'email'; },
  });
  const app = createApp(store, auth);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  await rm(dir, { recursive: true });
});

const call = (method, url, body) =>
  fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie && { cookie }) },
    body: body && JSON.stringify(body),
  });
const trade = (over = {}) => ({
  person: 'arun', date: '2026-12-18',
  invested: 20000, newCapital: 20000, profit: 4000, note: '', ...over,
});

test('anyone can check that the server is awake', async () => {
  const res = await call('GET', '/health');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-app'), 'trade-journal');
});

test('data is private until the right PIN is given', async () => {
  assert.equal((await call('GET', '/trades')).status, 401);
  assert.equal((await call('GET', '/export/pdf?person=arun')).status, 401);
  assert.equal((await call('GET', '/log')).status, 401);
  assert.equal((await call('POST', '/login', { pin: '0000' })).status, 401);
  const ok = await call('POST', '/login', { pin: PIN });
  assert.equal(ok.status, 200);
  cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('GET', '/trades')).status, 200);
});

test('reused capital counts once, added capital counts on top', async () => {
  // Sent together: every one must survive.
  const saved = await Promise.all([
    trade(),
    trade({ invested: 10000, newCapital: 0, profit: -1500 }),
    trade({ date: '2026-12-19', invested: 40000, newCapital: 20000, profit: 2500.5 }),
    trade({ person: 'inita', date: '2026-11-03', invested: 15000, newCapital: 15000, profit: 1000 }),
  ].map((t) => call('POST', '/trades', t)));
  assert.deepEqual(saved.map((r) => r.status), [201, 201, 201, 201]);

  const { trades } = await (await call('GET', '/trades')).json();
  const arun = trades.filter((t) => t.person === 'arun');
  const s = summarize(arun);
  assert.equal(s.invested, 70000);
  assert.equal(s.capital, 40000);
  assert.equal(s.profit, 5000.5);
  assert.equal(s.balance, 45000.5);
  assert.deepEqual(
    groupBy(arun, 'day').map((g) => [g.key, g.calls, g.profit]),
    [['2026-12-19', 1, 2500.5], ['2026-12-18', 2, 2500]],
  );
  assert.deepEqual(groupBy(trades, 'month').map((g) => g.key), ['2026-12', '2026-11']);

  assert.equal((await (await openFileStore(dir)).list()).length, 4, 'survives a restart');
});

test('bad entries are refused', async () => {
  for (const bad of [
    { person: 'someone' }, { date: '2026-02-30' }, { invested: 0 }, { invested: '20000' },
    { invested: 100, newCapital: 200 }, { newCapital: -5 }, { profit: null },
  ]) {
    assert.equal((await call('POST', '/trades', trade(bad))).status, 400, JSON.stringify(bad));
  }
});

test('Excel and PDF contain the right rows', async () => {
  const x = await call('GET', '/export/xlsx?person=arun&month=2026-12');
  assert.equal(x.status, 200);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await x.arrayBuffer());
  assert.deepEqual(book.worksheets.map((w) => w.name), ['Total', 'Month wise', 'Day wise', 'All calls']);
  const calls = book.getWorksheet('All calls');
  assert.equal(calls.getCell('C7').result, 70000);
  assert.equal(calls.getCell('E7').formula, 'SUM(E4:E6)');

  const p = await call('GET', '/export/pdf?person=both');
  assert.equal(p.status, 200);
  assert.equal(Buffer.from(await p.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  assert.equal((await call('GET', '/export/pdf?person=arun&month=2031-04')).status, 200, 'empty month');
  assert.equal((await call('GET', '/export/doc?person=arun')).status, 404);
});

test('a call can be edited and deleted', async () => {
  const { trades } = await (await call('GET', '/trades')).json();
  const { id } = trades[0];
  assert.equal((await (await call('PUT', `/trades/${id}`, trade({ profit: 9 }))).json()).profit, 9);
  assert.equal((await call('PUT', `/trades/${id}`, trade({ profit: 9 }))).status, 200, 'saved again unchanged');
  assert.equal((await call('DELETE', `/trades/${id}`)).status, 200);
  assert.equal((await call('DELETE', `/trades/${id}`)).status, 404);

  const { log } = await (await call('GET', '/log')).json();
  assert.deepEqual(log.map((l) => l.action), ['deleted', 'changed', 'added', 'added', 'added', 'added'], 'newest first');
  assert.equal(log[0].before.id, id);
  assert.equal(log[1].before.profit, trades[0].profit);
  assert.equal(log[1].after.profit, 9);
});

test('a damaged file is reported, not overwritten', async () => {
  const broken = path.join(dir, 'broken');
  await mkdir(broken);
  await writeFile(path.join(broken, 'trades.json'), '[{"id":');
  await assert.rejects(openFileStore(broken), /Cannot read/);
});

test('the PIN changes only through the approval link, once', async () => {
  const oldCookie = cookie;
  cookie = undefined;
  assert.equal((await call('POST', '/pin/reset', { token: 'guess', pin: '2468' })).status, 400);
  const asked = await call('POST', '/pin/forgot');
  assert.equal(asked.status, 200);
  assert.doesNotMatch(await asked.text(), /reset=/, 'the link is never shown to the person asking');
  assert.equal((await call('POST', '/pin/forgot')).status, 429);

  assert.match(links[0], /^http:\/\/journal\.test\/#reset=[0-9a-f]{64}$/);
  const token = links[0].split('=')[1];
  assert.equal((await call('POST', '/pin/reset', { token, pin: '12' })).status, 400);
  assert.equal((await call('POST', '/pin/reset', { token, pin: '2468' })).status, 200);
  assert.equal((await call('POST', '/pin/reset', { token, pin: '9999' })).status, 400, 'used once');

  assert.equal((await call('POST', '/login', { pin: PIN })).status, 401, 'old PIN stops working');
  assert.equal((await call('POST', '/login', { pin: '2468' })).status, 200);
  cookie = oldCookie;
  assert.equal((await call('GET', '/trades')).status, 401, 'other devices are signed out');
});

test('repeated wrong PINs are locked out', async () => {
  let last;
  for (let i = 0; i < 9; i++) last = await call('POST', '/login', { pin: '1111' });
  assert.equal(last.status, 429);
});

test('the reset link is emailed, or logged when that fails', async (t) => {
  const logged = [];
  t.mock.method(console, 'log', (text) => logged.push(text));
  t.mock.method(console, 'error', () => {});
  const sent = [];
  const sender = (answer, apiKey = ' key ') => createResetSender({
    email: 'owner@journal.test',
    apiKey,
    fetch: async (url, options) => { sent.push({ url, ...options }); return answer(); },
  });
  const link = 'http://journal.test/#reset=abc';

  assert.equal(await sender(() => Response.json({ id: '1' }))(link), 'email');
  assert.equal(sent[0].url, 'https://api.resend.com/emails');
  assert.equal(sent[0].headers.Authorization, 'Bearer key');
  const mail = JSON.parse(sent[0].body);
  assert.deepEqual(mail.to, ['owner@journal.test']);
  assert.ok(mail.text.includes(link) && mail.html.includes(link));
  assert.equal(logged.length, 0, 'a link that was emailed is not logged');

  assert.equal(await sender(() => Response.json({ message: 'no' }, { status: 403 }))(link), 'console');
  assert.equal(await sender(() => { throw new Error('offline'); })(link), 'console');
  assert.equal(logged.length, 2);
  assert.equal(await sender(() => Response.json({}), '')(link), 'console');
  assert.equal(sent.length, 3, 'nothing is sent without a key');
});

test('browser scripts have no syntax errors', async () => {
  const dir = path.join(import.meta.dirname, '../public');
  for (const name of (await readdir(dir)).filter((file) => file.endsWith('.js'))) {
    // Read as a module from stdin, the way the page loads them.
    const { status, stderr } = spawnSync(process.execPath, ['--input-type=module', '--check', '-'], {
      input: await readFile(path.join(dir, name)), encoding: 'utf8',
    });
    assert.equal(status, 0, `${name}: ${stderr}`);
  }
});

// Run with TEST_MONGODB_URI pointing at an empty throwaway database server.
test('MongoDB storage behaves the same', { skip: !process.env.TEST_MONGODB_URI }, async () => {
  const store = await openMongoStore(process.env.TEST_MONGODB_URI);
  try {
    const t = { id: 'a1', ...trade(), createdAt: '2026-12-18T10:00:00.000Z' };
    assert.deepEqual(await store.insert(t), t);
    assert.deepEqual(await store.list(), [t]);
    assert.deepEqual(await store.update('a1', { profit: 5 }), { before: t, after: { ...t, profit: 5 } });
    assert.equal(await store.update('zz', { profit: 5 }), null);
    assert.equal((await store.remove('a1')).id, 'a1');
    assert.equal(await store.remove('a1'), null);
    const entry = (at) => ({ at, action: 'deleted', before: t, after: null });
    await store.addLog(entry('2026-12-18T10:00:00.000Z'));
    await store.addLog(entry('2026-12-19T10:00:00.000Z'));
    assert.deepEqual(await store.listLog(1), [entry('2026-12-19T10:00:00.000Z')]);
    assert.equal(await store.getSettings(), null);
    await store.saveSettings({ pinHash: 'x', reset: null });
    await store.saveSettings({ pinHash: 'y', reset: null });
    assert.deepEqual(await store.getSettings(), { pinHash: 'y', reset: null });
  } finally {
    await store.close();
  }
});
