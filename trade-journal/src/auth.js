import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { InputError } from './validate.js';

const COOKIE = 'tj_session';
const MINUTE = 60 * 1000;
const SESSION_MS = 30 * 24 * 60 * MINUTE;
const RESET_MS = 30 * MINUTE;

// A PIN is short, so guessing is limited both per device and overall.
const TRIES_PER_DEVICE = 8;
const DEVICE_WINDOW = 15 * MINUTE;
const TRIES_OVERALL = 60;
const OVERALL_WINDOW = 60 * MINUTE;

export const isPin = (pin) => typeof pin === 'string' && /^\d{4,8}$/.test(pin);

const hashPin = (pin, salt) => scryptSync(pin, salt, 32).toString('hex');
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** A fresh session secret each time, so changing the PIN signs every device out. */
function pinSettings(pin) {
  const salt = randomBytes(16).toString('hex');
  return { pinSalt: salt, pinHash: hashPin(pin, salt), sessionSecret: randomBytes(32).toString('hex'), reset: null };
}

/** Counts events inside a time window. */
function createLimiter(max, windowMs) {
  const entries = new Map();
  const current = (key) => {
    const entry = entries.get(key);
    if (entry && entry.until > Date.now()) return entry;
    entries.delete(key);
    return null;
  };
  return {
    blocked: (key) => (current(key)?.count ?? 0) >= max,
    hit(key) {
      for (const k of entries.keys()) current(k);
      const entry = current(key) ?? { count: 0, until: Date.now() + windowMs };
      entry.count += 1;
      entries.set(key, entry);
    },
    clear: (key) => entries.delete(key),
  };
}

/** sendResetLink(link, token) resolves to 'email' or 'console', depending on where the link went. */
export async function createAuth(store, { defaultPin, publicUrl, sendResetLink }) {
  let settings = await store.getSettings();
  const save = async (next) => {
    await store.saveSettings(next);
    settings = next;
  };
  if (!settings) {
    if (!isPin(defaultPin)) throw new Error('Set DEFAULT_PIN to 4 to 8 digits. It is the PIN until someone resets it.');
    await save(pinSettings(defaultPin));
  }

  const perDevice = createLimiter(TRIES_PER_DEVICE, DEVICE_WINDOW);
  const overall = createLimiter(TRIES_OVERALL, OVERALL_WINDOW);
  const resetMinute = createLimiter(1, MINUTE);
  const resetDay = createLimiter(10, 24 * 60 * MINUTE);

  const sign = (expiry) => createHmac('sha256', settings.sessionSecret).update(expiry).digest('hex');
  const cookieOptions = (req) => ({ httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/' });

  function startSession(req, res) {
    const expiry = String(Date.now() + SESSION_MS);
    res.cookie(COOKIE, `${expiry}.${sign(expiry)}`, { ...cookieOptions(req), maxAge: SESSION_MS });
    res.json({ ok: true });
  }

  function isSignedIn(req) {
    const raw = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
    const [expiry, mac] = (raw?.slice(COOKIE.length + 1) ?? '').split('.');
    return Boolean(expiry && mac && Number(expiry) > Date.now() && same(mac, sign(expiry)));
  }

  return {
    guard: (req, res, next) =>
      isSignedIn(req) ? next() : res.status(401).json({ error: 'Enter your PIN.' }),

    login(req, res) {
      if (perDevice.blocked(req.ip) || overall.blocked('all')) {
        return res.status(429).json({ error: 'Too many wrong PINs. Wait 15 minutes, or reset the PIN.' });
      }
      const pin = req.body?.pin;
      if (!isPin(pin) || !same(hashPin(pin, settings.pinSalt), settings.pinHash)) {
        perDevice.hit(req.ip);
        overall.hit('all');
        return res.status(401).json({ error: 'Wrong PIN.' });
      }
      perDevice.clear(req.ip);
      startSession(req, res);
    },

    logout(req, res) {
      res.clearCookie(COOKIE, cookieOptions(req));
      res.json({ ok: true });
    },

    async forgot(_req, res) {
      if (resetMinute.blocked('all') || resetDay.blocked('all')) {
        return res.status(429).json({ error: 'A reset link was just sent. Wait a minute before asking again.' });
      }
      resetMinute.hit('all');
      resetDay.hit('all');
      const token = randomBytes(32).toString('hex');
      await save({ ...settings, reset: { hash: hashToken(token), expires: Date.now() + RESET_MS } });
      // After # so the token never reaches server logs. publicUrl is fixed by the owner
      // because a link built from the request could be pointed at someone else's site.
      const sentTo = await sendResetLink(`${publicUrl}/#reset=${token}`, token);
      res.json({ sentTo });
    },

    async reset(req, res) {
      const { token, pin } = req.body ?? {};
      if (!isPin(pin)) throw new InputError('The PIN must be 4 to 8 digits.');
      const { reset } = settings;
      if (typeof token !== 'string' || !reset || reset.expires < Date.now() || !same(hashToken(token), reset.hash)) {
        return res.status(400).json({ error: 'This link has expired or was already used. Ask for a new one.' });
      }
      await save(pinSettings(pin));
      perDevice.clear(req.ip);
      overall.clear('all');
      startSession(req, res);
    },
  };
}
