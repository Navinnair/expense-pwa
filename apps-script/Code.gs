/**
 * Expense Tracker backend.
 * Paste into the Google Sheet's Apps Script editor (Extensions → Apps Script).
 * Set Script Property TOKEN (Project Settings → Script Properties), then
 * Deploy → New deployment → Web app, Execute as: Me, Who has access: Anyone.
 */

const SHEETS = {
  Categories: ['id', 'name', 'createdAt'],
  Expenses: ['id', 'date', 'categoryId', 'amount', 'note', 'createdAt'],
  Todos: ['id', 'date', 'text', 'done', 'createdAt'],
};

function doGet() {
  return json({ ok: true, message: 'Expense API is running. Use POST.' });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json({ error: 'Bad JSON' });
  }
  try {
    const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token) return json({ error: 'TOKEN not set in Script Properties' });
    if (req.token !== token) return json({ error: 'Invalid token' });

    const data = req.data || {};
    if (req.action === 'list') return json(list());

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      switch (req.action) {
        case 'addCategory': return json(addCategory(data));
        case 'deleteCategory': return json(deleteCategory(data));
        case 'addExpense': return json(addExpense(data));
        case 'deleteExpense': return json(deleteExpense(data));
        case 'addTodo': return json(addTodo(data));
        case 'setTodoDone': return json(setTodoDone(data));
        case 'deleteTodo': return json(deleteTodo(data));
        default: return json({ error: 'Unknown action: ' + req.action });
      }
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json({ error: String(err.message || err) });
  }
}

function list() {
  return { categories: rows('Categories'), expenses: rows('Expenses'), todos: rows('Todos') };
}

function addCategory(d) {
  const name = String(d.name || '').trim();
  if (!name) throw new Error('Category name is required');
  const exists = rows('Categories').some(c => c.name.toLowerCase() === name.toLowerCase());
  if (exists) throw new Error('Category "' + name + '" already exists');
  const category = { id: Utilities.getUuid(), name: name, createdAt: new Date().toISOString() };
  append('Categories', category);
  return { category: category };
}

function deleteCategory(d) {
  if (rows('Expenses').some(x => x.categoryId === d.id)) {
    throw new Error('Category has expenses. Delete those first.');
  }
  removeRow('Categories', d.id);
  return { ok: true };
}

function addExpense(d) {
  const date = String(d.date || '');
  const amount = Number(d.amount);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Date must be YYYY-MM-DD');
  if (!(amount > 0)) throw new Error('Amount must be greater than 0');
  if (!rows('Categories').some(c => c.id === d.categoryId)) throw new Error('Unknown category');
  const expense = {
    id: Utilities.getUuid(),
    date: date,
    categoryId: d.categoryId,
    amount: Math.round(amount * 100) / 100,
    note: String(d.note || '').trim(),
    createdAt: new Date().toISOString(),
  };
  append('Expenses', expense);
  return { expense: expense };
}

function deleteExpense(d) {
  removeRow('Expenses', d.id);
  return { ok: true };
}

function addTodo(d) {
  const date = String(d.date || '');
  const text = String(d.text || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Date must be YYYY-MM-DD');
  if (!text) throw new Error('Task text is required');
  const todo = { id: Utilities.getUuid(), date: date, text: text, done: false, createdAt: new Date().toISOString() };
  append('Todos', todo);
  return { todo: todo };
}

function setTodoDone(d) {
  const sh = sheet('Todos');
  const r = findRow(sh, d.id);
  sh.getRange(r, SHEETS.Todos.indexOf('done') + 1).setValue(d.done === true);
  return { ok: true };
}

function deleteTodo(d) {
  removeRow('Todos', d.id);
  return { ok: true };
}

// ---- helpers ----

function sheet(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.appendRow(SHEETS[name]);
    sh.setFrozenRows(1);
    // Keep the date column as plain text so Sheets doesn't convert it.
    if (name === 'Expenses' || name === 'Todos') sh.getRange('B:B').setNumberFormat('@');
  }
  return sh;
}

function rows(name) {
  const values = sheet(name).getDataRange().getValues();
  const headers = values.shift();
  const tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  return values.map(r => {
    const o = {};
    headers.forEach((h, i) => {
      const v = r[i];
      o[h] = Object.prototype.toString.call(v) === '[object Date]'
        ? (h === 'date' ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : v.toISOString())
        : v;
    });
    return o;
  });
}

function append(name, obj) {
  sheet(name).appendRow(SHEETS[name].map(h => obj[h]));
}

// Returns the 1-based sheet row holding this id.
function findRow(sh, id) {
  const ids = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  for (let i = 1; i < ids.length; i++) {
    if (ids[i][0] === id) return i + 1;
  }
  throw new Error('Not found');
}

function removeRow(name, id) {
  const sh = sheet(name);
  sh.deleteRow(findRow(sh, id));
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
