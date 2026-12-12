'use strict';

const $ = id => document.getElementById(id);
const state = { categories: [], expenses: [], range: 'this' };
const cfg = {
  get url() { return localStorage.getItem('apiUrl') || ''; },
  get token() { return localStorage.getItem('apiToken') || ''; },
};

// ---------- helpers ----------
const pad = n => String(n).padStart(2, '0');
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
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
  $('title').textContent = id === 'settings' ? 'Settings' : 'Expenses';
  status('');
  render();
}

// ---------- rendering ----------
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

function render() {
  const cats = [...state.categories].sort((a, b) => a.name.localeCompare(b.name));

  $('fCat').innerHTML = cats.length
    ? cats.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')
    : '<option value="">Add a category first</option>';

  $('catList').innerHTML = cats.map(c =>
    `<div class="item">${esc(c.name)}<button class="del" data-cat="${esc(c.id)}" aria-label="Delete">🗑</button></div>`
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
    return `<div class="bar"><div class="top"><span>${esc(catName(id))}</span><span>${fmtAmt(amt)} <span class="sub">${pct}%</span></span></div><div class="track"><div class="fill" style="width:${pct}%"></div></div></div>`;
  }).join('');

  $('expList').innerHTML = inRange.map(x =>
    `<div class="item"><div>${fmtDay(x.date)} · ${esc(catName(x.categoryId))}<div class="sub">${esc(x.note) || '&nbsp;'}</div></div>` +
    `<div>${fmtAmt(x.amount)} <button class="del" data-exp="${esc(x.id)}" aria-label="Delete">🗑</button></div></div>`
  ).join('') || '<div class="item sub">No expenses in this range</div>';
}

// ---------- actions ----------
async function load() {
  if (!cfg.url || !cfg.token) { show('settings'); return; }
  await run(null, async () => {
    const d = await api('list');
    state.categories = d.categories;
    state.expenses = d.expenses;
    render();
  });
}

$('addForm').addEventListener('submit', e => {
  e.preventDefault();
  const btn = e.submitter;
  const data = { date: $('fDate').value, categoryId: $('fCat').value, amount: $('fAmt').value, note: $('fNote').value };
  run(btn, async () => {
    const { expense } = await api('addExpense', data);
    state.expenses.push(expense);
    $('fAmt').value = '';
    $('fNote').value = '';
    render();
  }, `✓ Saved ${fmtAmt(data.amount)}`);
});

$('catForm').addEventListener('submit', e => {
  e.preventDefault();
  const btn = e.submitter;
  run(btn, async () => {
    const { category } = await api('addCategory', { name: $('newCat').value });
    state.categories.push(category);
    $('newCat').value = '';
    render();
  }, '✓ Category added');
});

$('catList').addEventListener('click', e => {
  const id = e.target.dataset.cat;
  if (!id) return;
  run(e.target, async () => {
    await api('deleteCategory', { id });
    state.categories = state.categories.filter(c => c.id !== id);
    render();
  }, '✓ Category deleted');
});

$('expList').addEventListener('click', e => {
  const id = e.target.dataset.exp;
  if (!id) return;
  run(e.target, async () => {
    await api('deleteExpense', { id });
    state.expenses = state.expenses.filter(x => x.id !== id);
    render();
  }, '✓ Expense deleted');
});

$('chips').addEventListener('click', e => {
  const r = e.target.dataset.r;
  if (!r) return;
  state.range = r;
  document.querySelectorAll('#chips button').forEach(b => b.classList.toggle('on', b === e.target));
  $('customRange').hidden = r !== 'custom';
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
    state.categories = d.categories;
    state.expenses = d.expenses;
    render();
  }, '✓ Connected');
});

document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.s)));
$('gear').addEventListener('click', () => show('settings'));

// ---------- init ----------
const today = new Date();
$('fDate').value = isoDate(today);
$('rFrom').value = isoDate(new Date(today.getFullYear(), today.getMonth(), 1));
$('rTo').value = isoDate(today);
$('sUrl').value = cfg.url;
$('sToken').value = cfg.token;
show('add');
load();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
