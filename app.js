'use strict';

const $ = id => document.getElementById(id);
const state = { categories: [], expenses: [], todos: [], range: 'this', loaded: false, catFilter: null, showEarlier: false };

// Last data from the Sheet, kept in the browser so the app opens instantly.
function saveCache() {
  const clean = arr => arr.filter(x => !x.pending);
  localStorage.setItem('cache', JSON.stringify({ categories: clean(state.categories), expenses: clean(state.expenses), todos: clean(state.todos) }));
}
function loadCache() {
  try {
    const c = JSON.parse(localStorage.getItem('cache'));
    if (c) { state.categories = c.categories; state.expenses = c.expenses; state.todos = c.todos || []; state.loaded = true; }
  } catch { /* ignore broken cache */ }
}

// Writes run one at a time in the background. The screen updates first (optimistic),
// and is rolled back if the Sheet call fails.
let queue = Promise.resolve();
let pending = 0;
const idMap = {}; // temp category id -> real id, for expenses added before the category saved
const tmpId = () => 'tmp-' + Math.random().toString(36).slice(2);
function sync() { $('sync').hidden = pending === 0 && !state.refreshing; }
function enqueue(task, rollback) {
  pending++; sync();
  queue = queue.then(task).catch(err => {
    rollback();
    status(err.message || 'Could not reach the Sheet', true);
    render();
  }).finally(() => { pending--; saveCache(); sync(); });
}
const cfg = {
  get url() { return localStorage.getItem('apiUrl') || ''; },
  get token() { return localStorage.getItem('apiToken') || ''; },
};

// ---------- helpers ----------
const pad = n => String(n).padStart(2, '0');
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
// The Sheet may hand back a date as 'YYYY-MM-DD', a full timestamp, or a serial number.
// Normalise everything to 'YYYY-MM-DD' in the user's local time.
function normDate(v) {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = typeof v === 'number' ? new Date(Date.UTC(1899, 11, 30) + v * 864e5) : new Date(v);
  return isNaN(d) ? String(v) : isoDate(typeof v === 'number' ? new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : d);
}
const normExpense = x => ({ ...x, date: normDate(x.date) });
const normTodo = t => ({ ...t, date: normDate(t.date), done: t.done === true || t.done === 'TRUE' });
const shiftDay = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return isoDate(d); };
const fmtAmt = n => Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDay = s => parseDate(s).toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function status(msg, isErr = false) {
  const el = $('status');
  el.textContent = msg;
  el.classList.toggle('err', isErr);
}

async function api(action, data = {}, url = cfg.url, token = cfg.token) {
  // text/plain body avoids a CORS preflight, which Apps Script can't answer.
  const res = await fetch(url, { method: 'POST', body: JSON.stringify({ token, action, data }) });
  const json = await res.json();
  if (json.error) throw new Error(json.error);
  return json;
}

// Runs an API call with a busy button and status messages.
async function run(btn, fn, okMsg) {
  if (btn) btn.disabled = true;
  status('Working…');
  try {
    await fn();
    status(okMsg || '');
  } catch (err) {
    status(err.message || 'Request failed', true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ---------- navigation ----------
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id));
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.s === id));
  $('title').textContent = { settings: 'Settings', todo: 'Todo' }[id] || 'Expenses';
  status('');
  render();
}

// ---------- rendering ----------
// Stable colour per category, derived from its id (same on every device).
function catColor(id) {
  let h = 0;
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360}, 65%, 45%)`;
}
// Items still saving get a "saving…" label instead of a delete button.
const delBtn = (kind, x) => x.pending
  ? '<span class="sub">saving…</span>'
  : `<button class="del" data-${kind}="${esc(x.id)}" aria-label="Delete">🗑</button>`;
const dot = id => `<span class="dot" style="background:${catColor(id)}"></span>`;

function catName(id) {
  const c = state.categories.find(c => c.id === id);
  return c ? c.name : '(deleted)';
}

function rangeDates() {
  const t = new Date();
  if (state.range === 'this') return [new Date(t.getFullYear(), t.getMonth(), 1), new Date(t.getFullYear(), t.getMonth() + 1, 0)];
  if (state.range === 'last') return [new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 0)];
  return [parseDate($('rFrom').value), parseDate($('rTo').value)];
}

const skeleton = n => Array.from({ length: n }, () => '<div class="item"><span class="skel"></span><span class="skel short"></span></div>').join('');

function render() {
  if (!state.loaded) {
    ['catList', 'expList', 'dayList', 'todoList'].forEach(id => { $(id).innerHTML = skeleton(3); });
    $('fCat').innerHTML = '<option value="">Loading…</option>';
    return;
  }
  const cats = [...state.categories].sort((a, b) => a.name.localeCompare(b.name));

  const picked = $('fCat').value; // keep the user's choice across re-renders
  $('fCat').innerHTML = cats.length
    ? cats.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')
    : '<option value="">Add a category first</option>';
  const realId = idMap[picked] || picked; // temp category may have just got its real id
  if (cats.some(c => c.id === realId)) $('fCat').value = realId;

  $('catList').innerHTML = cats.map(c =>
    `<div class="item${c.pending ? ' pending' : ''}"><span>${dot(c.id)}${esc(c.name)}</span>${delBtn('cat', c)}</div>`
  ).join('') || '<div class="item sub">No categories yet</div>';

  const [s, e] = rangeDates();
  const from = isoDate(s), to = isoDate(e);
  $('rangeTxt').textContent = `${s.toLocaleDateString(undefined, { day: '2-digit', month: 'short' })} – ${e.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}`;

  const inRange = state.expenses
    .filter(x => x.date >= from && x.date <= to)
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)));
  const total = inRange.reduce((t, x) => t + Number(x.amount), 0);
  $('total').textContent = fmtAmt(total);

  const byCat = {};
  inRange.forEach(x => { byCat[x.categoryId] = (byCat[x.categoryId] || 0) + Number(x.amount); });
  $('bars').innerHTML = Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([id, amt]) => {
    const pct = Math.round(amt / total * 100);
    const off = state.catFilter && state.catFilter !== id ? ' off' : '';
    return `<div class="bar${off}" data-bar="${esc(id)}"><div class="top"><span>${dot(id)}${esc(catName(id))}</span><span>${fmtAmt(amt)} <span class="sub">${pct}%</span></span></div><div class="track"><div class="fill" style="width:${pct}%;background:${catColor(id)}"></div></div></div>`;
  }).join('');

  // Tapping a category bar shows only that category's items; tap again to clear.
  if (state.catFilter && !byCat[state.catFilter]) state.catFilter = null;
  const shown = state.catFilter ? inRange.filter(x => x.categoryId === state.catFilter) : inRange;
  $('expTitle').textContent = state.catFilter ? `Expenses · ${catName(state.catFilter)} (tap bar again to show all)` : 'Expenses';

  // Group by day (newest first), with a header showing the day's total.
  const byDay = {};
  shown.forEach(x => { (byDay[x.date] ||= []).push(x); });
  $('expList').innerHTML = Object.entries(byDay).map(([day, items]) =>
    `<div class="item dayHead"><span>${parseDate(day).toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short' })}</span>` +
    `<span>${fmtAmt(items.reduce((t, x) => t + Number(x.amount), 0))}</span></div>` +
    items.map(x =>
      `<div class="item${x.pending ? ' pending' : ''}"><div>${dot(x.categoryId)}${esc(catName(x.categoryId))}<div class="sub">${esc(x.note) || '&nbsp;'}</div></div>` +
      `<div>${fmtAmt(x.amount)} ${delBtn('exp', x)}</div></div>`
    ).join('')
  ).join('') || '<div class="item sub">No expenses in this range</div>';

  renderDay();
  renderTodos();
}

// ---------- todos ----------
const todoRow = (t, showDate) =>
  `<div class="item todo${t.done ? ' done' : ''}${t.pending ? ' pending' : ''}" data-todo="${esc(t.id)}">` +
  `<span class="tick">${t.done ? '✓' : ''}</span><span class="txt">${esc(t.text)}</span>` +
  (showDate ? `<span class="odate">${fmtDay(t.date)}</span>` : '') + delBtn('del-todo', t) + '</div>';

function renderTodos() {
  const day = $('tDate').value;
  if (!day || !state.loaded) return;
  const today = isoDate(new Date());
  const rel = { [today]: 'Today · ', [shiftDay(today, -1)]: 'Yesterday · ', [shiftDay(today, 1)]: 'Tomorrow · ' }[day] || '';
  $('tLabel').textContent = rel + parseDate(day).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  // Open tasks first, then done; each in the order they were added.
  const items = state.todos.filter(t => t.date === day)
    .sort((a, b) => a.done - b.done || String(a.createdAt).localeCompare(String(b.createdAt)));
  const done = items.filter(t => t.done).length;
  $('progTxt').textContent = items.length ? `${done} of ${items.length} done` : '';
  $('progBar').style.width = items.length ? `${done / items.length * 100}%` : '0';
  $('todoList').innerHTML = items.map(t => todoRow(t)).join('') || '<div class="item sub">Nothing planned. Add a task above.</div>';

  // Unfinished tasks from past days, shown only on today's list.
  const old = state.todos.filter(t => !t.done && t.date < today).sort((a, b) => b.date.localeCompare(a.date));
  const showLink = day === today && old.length > 0;
  $('earlier').hidden = !showLink;
  $('earlier').textContent = state.showEarlier ? 'Hide unfinished from earlier' : `${old.length} unfinished from earlier`;
  $('earlierList').hidden = !(showLink && state.showEarlier);
  $('earlierList').innerHTML = old.map(t => todoRow(t, true)).join('');
}

// Expenses for the date picked on the Add screen.
function renderDay() {
  const day = $('fDate').value;
  if (!day || !state.loaded) return;
  const label = parseDate(day).toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  $('dayTitle').textContent = day === isoDate(new Date()) ? `Today · ${label}` : label;

  const items = state.expenses
    .filter(x => x.date === day)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  $('dayTotal').textContent = items.length ? fmtAmt(items.reduce((t, x) => t + Number(x.amount), 0)) : '';
  $('dayList').innerHTML = items.map(x =>
    `<div class="item${x.pending ? ' pending' : ''}"><div>${dot(x.categoryId)}${esc(catName(x.categoryId))}<div class="sub">${esc(x.note) || '&nbsp;'}</div></div>` +
    `<div>${fmtAmt(x.amount)} ${delBtn('exp', x)}</div></div>`
  ).join('') || '<div class="item sub">Nothing added on this day yet</div>';
}

// ---------- actions ----------
function setData(d) {
  state.categories = d.categories;
  state.expenses = d.expenses.map(normExpense);
  state.todos = (d.todos || []).map(normTodo);
  state.loaded = true;
  saveCache();
}

// Shows cached data at once, then refreshes from the Sheet in the background.
async function load() {
  if (!cfg.url || !cfg.token) { show('settings'); return; }
  state.refreshing = true;
  sync();
  try {
    const d = await api('list');
    if (pending === 0) { setData(d); render(); } // don't overwrite unsaved local changes
  } catch (err) {
    status(err.message || 'Could not reach the Sheet', true);
  } finally {
    if (!state.loaded) { state.loaded = true; render(); }
    state.refreshing = false;
    sync();
  }
}

$('addForm').addEventListener('submit', e => {
  e.preventDefault();
  const data = { date: $('fDate').value, categoryId: $('fCat').value, amount: $('fAmt').value, note: $('fNote').value };
  if (!data.categoryId) return status('Add a category first', true);
  const temp = { ...data, id: tmpId(), amount: Number(data.amount), createdAt: new Date().toISOString(), pending: true };
  state.expenses.push(temp);
  $('fAmt').value = '';
  $('fNote').value = '';
  status(`✓ Saved ${fmtAmt(data.amount)}`);
  render();
  enqueue(async () => {
    const { expense } = await api('addExpense', { ...data, categoryId: idMap[data.categoryId] || data.categoryId });
    Object.assign(temp, normExpense(expense), { pending: false });
    render();
  }, () => { state.expenses = state.expenses.filter(x => x !== temp); });
});

$('catForm').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('newCat').value.trim();
  if (state.categories.some(c => c.name.toLowerCase() === name.toLowerCase())) {
    return status(`Category "${name}" already exists`, true);
  }
  const temp = { id: tmpId(), name, createdAt: new Date().toISOString(), pending: true };
  state.categories.push(temp);
  $('newCat').value = '';
  status('✓ Category added');
  render();
  enqueue(async () => {
    const { category } = await api('addCategory', { name });
    idMap[temp.id] = category.id;
    // Point any expenses added meanwhile at the real id.
    state.expenses.forEach(x => { if (x.categoryId === temp.id) x.categoryId = category.id; });
    Object.assign(temp, category, { pending: false });
    render();
  }, () => { state.categories = state.categories.filter(c => c !== temp); });
});

$('catList').addEventListener('click', e => {
  const id = e.target.dataset.cat;
  if (!id) return;
  if (state.expenses.some(x => x.categoryId === id)) return status('Category has expenses. Delete those first.', true);
  if (!confirm(`Delete category "${catName(id)}"?`)) return;
  const cat = state.categories.find(c => c.id === id);
  state.categories = state.categories.filter(c => c !== cat);
  status('✓ Category deleted');
  render();
  enqueue(() => api('deleteCategory', { id }), () => { state.categories.push(cat); });
});

function onDeleteExpense(e) {
  const id = e.target.dataset.exp;
  if (!id) return;
  const x = state.expenses.find(x => x.id === id);
  const what = `${fmtDay(x.date)} · ${catName(x.categoryId)} · ${fmtAmt(x.amount)}${x.note ? ` (${x.note})` : ''}`;
  if (!confirm(`Delete this expense?\n\n${what}`)) return;
  state.expenses = state.expenses.filter(y => y !== x);
  status('✓ Expense deleted');
  render();
  enqueue(() => api('deleteExpense', { id }), () => { state.expenses.push(x); });
}
$('expList').addEventListener('click', onDeleteExpense);
$('dayList').addEventListener('click', onDeleteExpense);
$('fDate').addEventListener('change', renderDay);

$('todoForm').addEventListener('submit', e => {
  e.preventDefault();
  const data = { date: $('tDate').value, text: $('tText').value.trim() };
  if (!data.text) return;
  const temp = { ...data, id: tmpId(), done: false, createdAt: new Date().toISOString(), pending: true };
  state.todos.push(temp);
  $('tText').value = '';
  render();
  enqueue(async () => {
    const { todo } = await api('addTodo', data);
    Object.assign(temp, normTodo(todo), { pending: false });
    render();
  }, () => { state.todos = state.todos.filter(t => t !== temp); });
});

function onTodoClick(e) {
  const row = e.target.closest('[data-todo]');
  if (!row) return;
  const t = state.todos.find(t => t.id === row.dataset.todo);
  if (!t || t.pending) return;
  if (e.target.closest('[data-del-todo]')) {
    if (!confirm(`Delete this task?\n\n${t.text}`)) return;
    state.todos = state.todos.filter(x => x !== t);
    render();
    enqueue(() => api('deleteTodo', { id: t.id }), () => { state.todos.push(t); });
    return;
  }
  t.done = !t.done;
  render();
  enqueue(() => api('setTodoDone', { id: t.id, done: t.done }), () => { t.done = !t.done; });
}
$('todoList').addEventListener('click', onTodoClick);
$('earlierList').addEventListener('click', onTodoClick);
$('earlier').addEventListener('click', () => { state.showEarlier = !state.showEarlier; renderTodos(); });
$('tDate').addEventListener('change', renderTodos);
$('tPrev').addEventListener('click', () => { $('tDate').value = shiftDay($('tDate').value || isoDate(new Date()), -1); renderTodos(); });
$('tNext').addEventListener('click', () => { $('tDate').value = shiftDay($('tDate').value || isoDate(new Date()), 1); renderTodos(); });

$('chips').addEventListener('click', e => {
  const r = e.target.dataset.r;
  if (!r) return;
  state.range = r;
  document.querySelectorAll('#chips button').forEach(b => b.classList.toggle('on', b === e.target));
  $('customRange').hidden = r !== 'custom';
  render();
});
$('bars').addEventListener('click', e => {
  const bar = e.target.closest('[data-bar]');
  if (!bar) return;
  state.catFilter = state.catFilter === bar.dataset.bar ? null : bar.dataset.bar;
  render();
});
$('rFrom').addEventListener('change', render);
$('rTo').addEventListener('change', render);

$('setForm').addEventListener('submit', e => {
  e.preventDefault();
  const btn = e.submitter;
  const url = $('sUrl').value.trim(), token = $('sToken').value;
  run(btn, async () => {
    const d = await api('list', {}, url, token);
    localStorage.setItem('apiUrl', url);
    localStorage.setItem('apiToken', token);
    setData(d);
    render();
  }, '✓ Connected');
});

document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.s)));
$('gear').addEventListener('click', () => show('settings'));

// ---------- init ----------
const today = new Date();
$('fDate').value = isoDate(today);
$('tDate').value = isoDate(today);
$('rFrom').value = isoDate(new Date(today.getFullYear(), today.getMonth(), 1));
$('rTo').value = isoDate(today);
$('sUrl').value = cfg.url;
$('sToken').value = cfg.token;
loadCache();
show('add');
load();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
