// Shared by the browser and the server, so the screen and the exports always agree.
// To rename someone, change `name` only: saved calls are linked by `id`.
export const PEOPLE = [
  { id: 'inita', name: 'Inita' },
  { id: 'arun', name: 'Arun' },
];

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

const sum = (list, key) => round2(list.reduce((total, t) => total + t[key], 0));

/**
 * invested: money placed across all calls (the same 20k used twice counts as 40k)
 * capital:  own money actually put in (the same 20k used twice counts as 20k)
 */
export function summarize(trades) {
  const invested = sum(trades, 'invested');
  const capital = sum(trades, 'newCapital');
  const profit = sum(trades, 'profit');
  return {
    calls: trades.length,
    wins: trades.filter((t) => t.profit > 0).length,
    losses: trades.filter((t) => t.profit < 0).length,
    invested,
    capital,
    profit,
    balance: round2(capital + profit),
    returnPct: invested ? round2((profit / invested) * 100) : 0,
    returnOnCapitalPct: capital ? round2((profit / capital) * 100) : 0,
  };
}

/** Groups by 'day' or 'month', newest first. */
export function groupBy(trades, period) {
  const length = period === 'month' ? 7 : 10;
  const groups = new Map();
  for (const t of trades) {
    const key = t.date.slice(0, length);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  return [...groups]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, list]) => ({
      key,
      trades: list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      ...summarize(list),
    }));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-12-20' -> '20 Dec 2026', '2026-12' -> 'Dec 2026' */
export function formatPeriod(key) {
  const [y, m, d] = key.split('-');
  return `${d ? `${Number(d)} ` : ''}${MONTHS[m - 1]} ${y}`;
}
