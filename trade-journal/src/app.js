import { randomUUID } from 'node:crypto';
import path from 'node:path';
import express from 'express';
import { PEOPLE } from '../public/calc.js';
import { toExcel, toPdf } from './export.js';
import { InputError, cleanTrade } from './validate.js';

const PUBLIC_DIR = path.join(import.meta.dirname, '..', 'public');
const EXPORTS = { xlsx: toExcel, pdf: toPdf };
const LOG_LIMIT = 200;
const GONE = { error: 'This call was already deleted.' };

export function createApp(store, auth, { behindProxy = false } = {}) {
  /** The trade is already saved by now, so a log problem must not look like a failed save. */
  async function record(action, { before = null, after = null }) {
    try {
      await store.addLog({ at: new Date().toISOString(), action, before, after });
    } catch (err) {
      console.error(`Could not write the activity log: ${err.message}`);
    }
  }

  const app = express();
  app.disable('x-powered-by');
  if (behindProxy) app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.set({
      'X-App': 'trade-journal', // lets the page tell our answers from the host's own pages
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });
  app.use(express.static(PUBLIC_DIR, { setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));

  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(express.json({ limit: '10kb' }));
  api.get('/health', (_req, res) => res.json({ ok: true }));
  api.post('/login', auth.login);
  api.post('/logout', auth.logout);
  api.post('/pin/forgot', auth.forgot);
  api.post('/pin/reset', auth.reset);
  api.use(auth.guard);

  api.get('/trades', async (_req, res) => {
    res.json({ trades: await store.list() });
  });
  api.post('/trades', async (req, res) => {
    const trade = { id: randomUUID(), ...cleanTrade(req.body), createdAt: new Date().toISOString() };
    await store.insert(trade);
    await record('added', { after: trade });
    res.status(201).json(trade);
  });
  api.put('/trades/:id', async (req, res) => {
    const fields = cleanTrade(req.body);
    const change = await store.update(req.params.id, fields);
    if (!change) return res.status(404).json(GONE);
    if (Object.keys(fields).some((k) => change.before[k] !== fields[k])) await record('changed', change);
    res.json(change.after);
  });
  api.delete('/trades/:id', async (req, res) => {
    const before = await store.remove(req.params.id);
    if (!before) return res.status(404).json(GONE);
    await record('deleted', { before });
    res.json({ ok: true });
  });
  api.get('/log', async (_req, res) => {
    res.json({ log: await store.listLog(LOG_LIMIT) });
  });

  api.get('/export/:format', async (req, res) => {
    const { format } = req.params;
    const { person, month = '' } = req.query;
    if (!Object.hasOwn(EXPORTS, format)) return res.status(404).json({ error: 'Unknown export type.' });
    const people = person === 'both' ? PEOPLE : PEOPLE.filter((p) => p.id === person);
    if (!people.length) throw new InputError('Unknown person.');
    if (month !== '' && !/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw new InputError('Unknown month.');

    const trades = (await store.list()).filter(
      (t) => people.some((p) => p.id === t.person) && t.date.startsWith(month),
    );
    res.attachment(`trades-${person}-${month || 'all'}.${format}`);
    res.send(await EXPORTS[format](trades, people, month));
  });

  api.use((_req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use('/api', api);

  app.use((err, _req, res, _next) => {
    if (err instanceof InputError) return res.status(400).json({ error: err.message });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Bad request.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
  });
  return app;
}
