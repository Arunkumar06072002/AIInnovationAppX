import { PEOPLE, round2 } from '../public/calc.js';

const MAX_AMOUNT = 1e10;

export class InputError extends Error {}

function amount(value, label, min = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > MAX_AMOUNT) {
    throw new InputError(`${label} must be a number.`);
  }
  if (value < min) throw new InputError(`${label} cannot be less than ${min}.`);
  return round2(value);
}

function isRealDate(value) {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Returns only the known fields, cleaned, or throws InputError. */
export function cleanTrade(body) {
  const b = body ?? {};
  if (!PEOPLE.some((p) => p.id === b.person)) throw new InputError('Unknown person.');
  if (!isRealDate(b.date)) throw new InputError('Enter a valid date.');

  const note = typeof b.note === 'string' ? b.note.trim() : '';
  if (note.length > 300) throw new InputError('The note is too long (300 characters at most).');

  const invested = amount(b.invested, 'Invested amount', 1);
  const newCapital = amount(b.newCapital, 'New money');
  if (newCapital > invested) throw new InputError('New money cannot be more than the invested amount.');
  const profit = amount(b.profit, 'Profit or loss', -MAX_AMOUNT);

  return { person: b.person, date: b.date, invested, newCapital, profit, note };
}
