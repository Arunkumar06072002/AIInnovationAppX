import { PEOPLE, formatPeriod, groupBy, round2, summarize } from './calc.js';

const $ = (selector, root = document) => root.querySelector(selector);

const remembered = localStorage.getItem('person');
const state = {
  trades: [],
  person: PEOPLE.some((p) => p.id === remembered) ? remembered : PEOPLE[0].id,
  view: 'day',
  month: '',
  editing: null,
  newMoneyTouched: false,
};

/* ---------- helpers ---------- */

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', trailingZeroDisplay: 'stripIfInteger' });
const money = (n) => rupees.format(n);
// The invisible joiner keeps the sign and the amount on one line.
const signed = (n) => `${n > 0 ? '+\u2060' : ''}${money(n)}`;
const tone = (n) => (n > 0 ? 'gain' : n < 0 ? 'loss' : '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function today() {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

/** '20,000.50' -> 20000.5; anything that is not a plain amount -> null */
function parseAmount(text) {
  const clean = text.replace(/[,\s₹]/g, '');
  return /^\d+(\.\d{1,2})?$/.test(clean) ? Number(clean) : null;
}

function say(form, text, good = false) {
  const message = $('.message', form);
  message.textContent = text;
  message.classList.toggle('good', good);
}

class ServerAsleep extends Error {}

async function request(method, url, body) {
  let res;
  try {
    res = await fetch(`/api${url}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body && JSON.stringify(body),
    });
  } catch { /* handled below, like an answer that is not from our server */ }
  if (!res?.headers.has('X-App')) {
    throw new ServerAsleep('The server is not answering. Check your connection, wait a minute and try again.');
  }
  if (res.ok) return res;
  const { error } = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/login') show('pin-view');
  throw new Error(error ?? 'Something went wrong. Please try again.');
}

/** Runs a form action with its buttons disabled, showing any error in the form. */
async function submit(form, action) {
  const buttons = [...form.querySelectorAll('button')];
  say(form, '');
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await action();
  } catch (err) {
    // An open dialog stays open so nothing typed in it is lost.
    if (err instanceof ServerAsleep && !form.closest('dialog')) showServer('asleep');
    else say(form, err.message);
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
}

function show(id) {
  for (const view of ['server-view', 'pin-view', 'reset-view', 'app-view']) $(`#${view}`).hidden = view !== id;
  if (id !== 'app-view') {
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    state.trades = [];
    $(`#${id} :is(input, button)`).focus();
  }
}

/* ---------- main screen ---------- */

const personTrades = () => state.trades.filter((t) => t.person === state.person);

function render() {
  const mine = personTrades();
  const all = summarize(mine);
  const now = summarize(mine.filter((t) => t.date === today()));

  $('#people').replaceChildren(...PEOPLE.map((p) => {
    const { profit } = summarize(state.trades.filter((t) => t.person === p.id && t.date === today()));
    const selected = p.id === state.person;
    const tab = el('button', { type: 'button', tabIndex: selected ? 0 : -1 },
      el('span', { className: 'avatar', textContent: p.name[0], ariaHidden: 'true' }),
      el('span', {}, el('b', { textContent: p.name }), el('small', { textContent: `Today ${signed(profit)}` })));
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', selected);
    tab.setAttribute('aria-controls', 'panel');
    tab.dataset.person = p.id;
    return tab;
  }));

  $('#today-label').textContent = `Today, ${formatPeriod(today())}`;
  $('#today-profit').textContent = signed(now.profit);
  $('#today-profit').className = `figure ${tone(now.profit)}`;
  $('#today-detail').textContent = now.calls
    ? `${money(now.invested)} invested in ${plural(now.calls, 'call')}`
    : 'No calls added today';

  $('#money').replaceChildren(...[
    ['Own money put in', money(all.capital), ''],
    ['Net profit', signed(all.profit), tone(all.profit)],
    ['Money now', money(all.balance), ''],
  ].map(([label, value, className]) => el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: value, className }))));

  const months = groupBy(mine, 'month').map((g) => g.key);
  if (!months.includes(state.month)) state.month = '';
  fillMonths($('#month'), months, state.month);
  $('#month').hidden = state.view !== 'day';
  document.querySelectorAll('#views button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === state.view));

  $('#report').replaceChildren(...(mine.length
    ? { day: dayView, month: monthView, total: totalView }[state.view](mine, all)
    : [el('p', { className: 'sheet empty', textContent: 'No calls yet. Add the first one to get started.' })]));
}

function fillMonths(select, months, selected) {
  select.replaceChildren(new Option('All dates', ''), ...months.map((m) => new Option(formatPeriod(m), m)));
  select.value = selected;
}

function dayView(trades) {
  return groupBy(trades.filter((t) => t.date.startsWith(state.month)), 'day').map((day) => {
    const details = [`${money(day.invested)} invested`, plural(day.calls, 'call')];
    if (day.capital) details.push(`${money(day.capital)} new money`);
    return el('section', { className: 'sheet' },
      el('div', { className: 'day-head' },
        el('h3', { textContent: formatPeriod(day.key) }),
        el('strong', { textContent: signed(day.profit), className: tone(day.profit) }),
        el('p', { className: 'hint', textContent: details.join(', ') })),
      ...day.trades.map(callRow));
  });
}

function callRow(t) {
  const source = t.newCapital ? `${money(t.newCapital)} new money` : 'Existing money';
  const row = el('button', { type: 'button', className: 'call', title: 'Edit this call' },
    el('span', { className: `mark ${tone(t.profit)}`, textContent: t.profit > 0 ? '↑' : t.profit < 0 ? '↓' : '–', ariaHidden: 'true' }),
    el('b', { textContent: `${money(t.invested)} invested` }),
    el('strong', { textContent: signed(t.profit), className: tone(t.profit) }),
    el('span', { className: 'hint', textContent: source + (t.note ? `. ${t.note}` : '') }));
  const remove = el('button', { type: 'button', className: 'bin', title: 'Delete this call', ariaLabel: `Delete the ${money(t.invested)} call` },
    $('#bin').content.cloneNode(true));
  const line = el('div', { className: 'row' }, row, remove);
  line.dataset.id = t.id;
  return line;
}

function monthView(trades) {
  const head = ['Month', 'Profit / loss', 'Invested', 'New money', 'Calls', 'Return'];
  const rows = groupBy(trades, 'month').map((m) => {
    const label = el('th', { textContent: formatPeriod(m.key), scope: 'row' });
    const cells = [signed(m.profit), money(m.invested), money(m.capital), m.calls, `${m.returnPct}%`].map((c) => el('td', { textContent: c }));
    cells[0].className = tone(m.profit);
    return el('tr', {}, label, ...cells);
  });
  return [el('div', { className: 'sheet scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { textContent: h, scope: 'col' })))),
    el('tbody', {}, ...rows)))];
}

function totalView(_trades, s) {
  const rows = [
    ['Calls taken', s.calls],
    ['Profit calls', s.wins],
    ['Loss calls', s.losses],
    ['Total invested in calls', money(s.invested)],
    ['Own money put in', money(s.capital)],
    ['Net profit / loss', signed(s.profit), tone(s.profit)],
    ['Own money + profit', money(s.balance)],
    ['Return on own money', `${s.returnOnCapitalPct}%`],
  ];
  return [el('div', { className: 'sheet' }, el('table', {}, el('tbody', {}, ...rows.map(([label, value, className = '']) =>
    el('tr', {}, el('th', { textContent: label, scope: 'row' }), el('td', { textContent: value, className }))))))];
}

async function load() {
  const { trades } = await (await request('GET', '/trades')).json();
  state.trades = trades;
  $('#load-message').textContent = '';
  show('app-view');
  render();
}

async function refresh() {
  const waiting = !$('#server-view').hidden && !starting;
  if (document.hidden || $('dialog[open]') || ($('#app-view').hidden && !waiting)) return;
  await open();
}

function selectPerson(id) {
  state.person = id;
  localStorage.setItem('person', id);
  render();
}

$('#people').addEventListener('click', (e) => {
  const tab = e.target.closest('[data-person]');
  if (tab) selectPerson(tab.dataset.person);
});
$('#people').addEventListener('keydown', (e) => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!step) return;
  const i = PEOPLE.findIndex((p) => p.id === state.person);
  selectPerson(PEOPLE[(i + step + PEOPLE.length) % PEOPLE.length].id);
  $('#people [aria-selected=true]').focus();
});
$('#views').addEventListener('click', (e) => {
  if (!e.target.dataset.view) return;
  state.view = e.target.dataset.view;
  render();
});
$('#month').addEventListener('change', (e) => {
  state.month = e.target.value;
  render();
});
$('#logout').addEventListener('click', async () => {
  try {
    await request('POST', '/logout');
    show('pin-view');
  } catch (err) {
    $('#load-message').textContent = err.message;
  }
});

/* ---------- sleeping server ---------- */

const START_LIMIT_MS = 3 * 60 * 1000;
let starting = false;

/** The free host puts the server to sleep when unused. Any request wakes it, which takes about a minute. */
async function isAwake(timeoutMs) {
  try {
    const res = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    return res.ok && res.headers.has('X-App');
  } catch {
    return false;
  }
}

function showServer(status) {
  const [title, text, button] = {
    asleep: navigator.onLine
      ? ['The server is asleep', 'It switches off when nobody is using the app. Your data is safe. Starting it takes about a minute.', 'Start server']
      : ['You are offline', 'Connect to the internet, then try again.', 'Try again'],
    checking: ['Opening AI Day Wallet', 'Connecting to the server…', ''],
    starting: ['Starting the server', 'This can take about a minute. The app opens by itself when it is ready.', 'Starting…'],
    failed: ['The server did not start', 'Check your internet connection and try again. If it keeps failing, the owner can check the service on Render.', 'Try again'],
  }[status];
  $('#server-title').textContent = title;
  $('#server-text').textContent = text;
  $('#start-server').textContent = button;
  $('#start-server').hidden = status === 'checking';
  $('#start-server').disabled = status === 'starting';
  $('#server-progress').hidden = !['checking', 'starting'].includes(status);
  $('#server-help').hidden = status !== 'failed';
  if ($('#server-view').hidden) show('server-view');
}

async function startServer() {
  starting = true;
  showServer('starting');
  const giveUp = Date.now() + START_LIMIT_MS;
  let awake = false;
  while (!awake && Date.now() < giveUp) {
    awake = await isAwake(20000);
    if (!awake) await new Promise((resolve) => { setTimeout(resolve, 2000); });
  }
  starting = false;
  if (awake) await open();
  else showServer('failed');
}

/** Shows the journal, the PIN screen, or the start button, whichever applies. */
async function open() {
  if (!(await isAwake(6000))) return showServer('asleep');
  if (resetToken) return show('reset-view');
  try {
    await load();
  } catch (err) {
    if (err instanceof ServerAsleep) showServer('asleep');
    else if ($('#pin-view').hidden) $('#load-message').textContent = err.message;
  }
}

$('#start-server').addEventListener('click', startServer);

/* ---------- add and edit ---------- */

const tradeDialog = $('#trade-dialog');
const tradeForm = $('#trade-form');
const field = tradeForm.elements;

/** This person's money, leaving out the call being edited. */
const moneyBefore = () => summarize(personTrades().filter((t) => t.id !== state.editing?.id));

function updateSource() {
  const { capital, balance } = moneyBefore();
  // After a loss less than the original capital is left; profit is not assumed to be reinvested.
  const existing = Math.max(0, Math.min(capital, balance));
  const invested = parseAmount(field.invested.value) ?? 0;
  const adding = field.source.value === 'add';

  $('#available').textContent = `(${money(Math.max(0, balance))} with profit)`;
  $('#new-money').hidden = !adding;
  field.newCapital.required = adding;
  if (adding && !state.newMoneyTouched) {
    field.newCapital.value = invested ? round2(Math.max(0, invested - existing)) : '';
  }

  const added = parseAmount(field.newCapital.value) ?? 0;
  let hint = '';
  if (adding && invested && added <= invested) {
    hint = `${money(round2(invested - added))} existing + ${money(added)} new = ${money(invested)}`;
  } else if (!adding && invested > balance) {
    hint = `This is ${money(round2(invested - Math.max(0, balance)))} more than the existing money. If you added money, choose the second option.`;
  }
  $('#source-hint').textContent = hint;
}

function openTrade(trade = null) {
  const person = PEOPLE.find((p) => p.id === state.person).name;
  state.editing = trade;
  state.newMoneyTouched = Boolean(trade?.newCapital);
  tradeForm.reset();
  say(tradeForm, '');
  $('#trade-title').textContent = trade ? `Edit ${person}'s call` : `Add ${person}'s call`;
  $('#delete').hidden = !trade;

  field.date.value = trade?.date ?? today();
  field.invested.value = trade?.invested ?? '';
  field.newCapital.value = trade?.newCapital || '';
  field.source.value = (trade ? trade.newCapital > 0 : moneyBefore().balance <= 0) ? 'add' : 'existing';
  field.outcome.value = trade?.profit < 0 ? 'loss' : 'profit';
  field.result.value = trade ? Math.abs(trade.profit) : '';
  field.note.value = trade?.note ?? '';
  updateSource();
  tradeDialog.showModal();
  if (!trade) field.invested.focus();
}

function readTrade() {
  const invested = parseAmount(field.invested.value);
  const newCapital = field.source.value === 'add' ? parseAmount(field.newCapital.value) : 0;
  const result = parseAmount(field.result.value);
  if (invested === null) throw new Error('Enter the invested amount as a number, like 20000.');
  if (newCapital === null) throw new Error('Enter the new money as a number, like 20000.');
  if (result === null) throw new Error('Enter the profit or loss as a number, like 4000.');
  return {
    person: state.person,
    date: field.date.value,
    invested,
    newCapital,
    profit: field.outcome.value === 'loss' && result ? -result : result,
    note: field.note.value,
  };
}

$('#add').addEventListener('click', () => openTrade());
$('#report').addEventListener('click', (e) => {
  const row = e.target.closest('[data-id]');
  if (!row || !e.target.closest('button')) return;
  const trade = state.trades.find((t) => t.id === row.dataset.id);
  if (e.target.closest('.bin')) openDelete(trade);
  else openTrade(trade);
});
tradeForm.addEventListener('input', (e) => {
  if (e.target === field.newCapital) state.newMoneyTouched = true;
  updateSource();
});
tradeForm.addEventListener('submit', (e) => {
  e.preventDefault();
  submit(tradeForm, async () => {
    const { editing } = state;
    const trade = readTrade();
    await request(editing ? 'PUT' : 'POST', editing ? `/trades/${editing.id}` : '/trades', trade);
    tradeDialog.close();
    // Otherwise a call saved in another month would seem to vanish.
    if (!trade.date.startsWith(state.month)) state.month = '';
    await refresh();
  });
});
$('#delete').addEventListener('click', () => {
  tradeDialog.close();
  openDelete(state.editing);
});

/* ---------- delete ---------- */

const deleteDialog = $('#delete-dialog');
const deleteForm = $('#delete-form');
const nameOf = (id) => PEOPLE.find((p) => p.id === id)?.name ?? id;
const describe = (t) => `${nameOf(t.person)}, ${formatPeriod(t.date)}: ${money(t.invested)} invested, ${signed(t.profit)}`;

function openDelete(trade) {
  say(deleteForm, '');
  deleteForm.dataset.trade = trade.id;
  $('#delete-text').textContent = describe(trade);
  deleteDialog.showModal();
}

deleteForm.addEventListener('submit', (e) => {
  e.preventDefault();
  submit(deleteForm, async () => {
    await request('DELETE', `/trades/${deleteForm.dataset.trade}`);
    deleteDialog.close();
    await refresh();
  });
});

/* ---------- activity log ---------- */

const logDialog = $('#log-dialog');
const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const LOG_FIELDS = [
  ['date', 'Date', formatPeriod],
  ['invested', 'Invested', money],
  ['newCapital', 'New money', money],
  ['profit', 'Result', signed],
  ['note', 'Note', (note) => note || 'none'],
];

function logItem({ at, action, before, after }) {
  const title = { added: 'Added', changed: 'Changed', deleted: 'Deleted' }[action];
  const changes = action === 'changed'
    ? LOG_FIELDS.filter(([key]) => before[key] !== after[key]).map(([key, label, format]) => `${label}: ${format(before[key])} → ${format(after[key])}`)
    : [];
  return el('li', {},
    el('b', { textContent: title, className: { added: 'gain', deleted: 'loss' }[action] ?? '' }),
    el('time', { className: 'hint', dateTime: at, textContent: when.format(new Date(at)) }),
    el('p', { textContent: describe(before ?? after) }),
    ...changes.map((text) => el('p', { className: 'hint', textContent: text })));
}

$('#log').addEventListener('click', async () => {
  const list = $('#log-list');
  say(logDialog, '');
  list.replaceChildren(el('li', { className: 'hint', textContent: 'Loading…' }));
  logDialog.showModal();
  try {
    const { log } = await (await request('GET', '/log')).json();
    list.replaceChildren(...(log.length
      ? log.map(logItem)
      : [el('li', { className: 'hint', textContent: 'Nothing yet. Calls you add, change or delete from now on appear here.' })]));
  } catch (err) {
    list.replaceChildren();
    say(logDialog, err.message);
  }
});

document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

/* ---------- export ---------- */

const IN_ANDROID_APP = navigator.userAgent.includes('AIDayWallet/');
const exportDialog = $('#export-dialog');
const exportForm = $('#export-form');
exportForm.elements.person.append(...PEOPLE.map((p) => new Option(p.name, p.id)), new Option('Both', 'both'));

$('#export').addEventListener('click', () => {
  say(exportForm, '');
  exportForm.elements.person.value = state.person;
  fillMonths(exportForm.elements.month, groupBy(state.trades, 'month').map((g) => g.key), state.view === 'day' ? state.month : '');
  exportDialog.showModal();
});
exportForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const format = e.submitter?.value || 'xlsx';
  submit(exportForm, async () => {
    const person = exportForm.elements.person.value;
    const month = exportForm.elements.month.value;
    const path = `/export/${format}?${new URLSearchParams({ person, month })}`;
    const res = await request('GET', path);
    if (IN_ANDROID_APP) {
      // The Android app cannot save a page-made file, so it downloads the address itself.
      location.href = `/api${path}`;
      exportDialog.close();
      return;
    }
    const url = URL.createObjectURL(await res.blob());
    el('a', { href: url, download: `trades-${person}-${month || 'all'}.${format}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    exportDialog.close();
  });
});

/* ---------- PIN ---------- */

const pinForm = $('#pin-form');
const resetForm = $('#reset-form');
let resetToken = '';

pinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  submit(pinForm, async () => {
    const { pin } = pinForm.elements;
    try {
      await request('POST', '/login', { pin: pin.value });
    } finally {
      pin.value = '';
    }
    await load();
  });
});
$('#forgot').addEventListener('click', () => {
  submit(pinForm, async () => {
    const { sentTo } = await (await request('POST', '/pin/forgot')).json();
    say(pinForm, sentTo === 'email'
      ? "An approval email was sent to the owner. Open its link to choose a new PIN."
      : 'The email could not be sent, so the approval link is shown in the server window.', true);
  });
});
resetForm.addEventListener('submit', (e) => {
  e.preventDefault();
  submit(resetForm, async () => {
    const { pin, again } = resetForm.elements;
    if (pin.value !== again.value) throw new Error('The two PINs do not match.');
    await request('POST', '/pin/reset', { token: resetToken, pin: pin.value });
    resetToken = '';
    resetForm.reset();
    await load();
  });
});

/* ---------- start ---------- */

function openResetLink() {
  const match = /^#reset=([0-9a-f]{64})$/.exec(location.hash);
  if (!match) return false;
  resetToken = match[1];
  history.replaceState(null, '', '/');
  show('reset-view');
  return true;
}

window.addEventListener('hashchange', openResetLink);
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, 30000); // picks up what the other person adds

openResetLink();
// Only shown when the answer is not almost instant, so a normal start does not flicker.
const splash = setTimeout(() => { if (!resetToken) showServer('checking'); }, 400);
open().finally(() => clearTimeout(splash));

navigator.serviceWorker?.register('/sw.js').catch(() => {});
