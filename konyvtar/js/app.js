import { texts } from './texts.js';
import { plain } from './plain.js';
import { enableSuggestions } from './suggest.js';

const demo = 'demo' in document.documentElement.dataset || new URLSearchParams(location.search).has('demo');
const { store } = await import(demo ? './demo-store.js' : './store.js');

const $ = id => document.getElementById(id);
const PAGE = 100;

const remember = {
  get: key => { try { return localStorage.getItem(`konyvtar-${key}`); } catch { return null; } },
  set: (key, value) => { try { localStorage.setItem(`konyvtar-${key}`, value); } catch { /* not remembered */ } },
};

let lang = texts[remember.get('lang')] ? remember.get('lang') : 'hu';
let librarian = false;
let books = new Map();      // id -> book, including everything the search looks at
let shown = [];             // ids in the list, in order; stable while the librarian works through it
let limit = PAGE;
let filter = 'all';
let selected = new Set();
let lastPicked = null;

const t = (key, ...args) => typeof texts[lang][key] === 'function' ? texts[lang][key](...args) : texts[lang][key];
const errorText = code => texts[lang].errors[code] || texts[lang].errors.other;

/* ---- Language ----------------------------------------------------------- */

function translate() {
  document.documentElement.lang = lang;
  document.title = t('library');
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll('[data-tp]')) el.placeholder = t(el.dataset.tp);
  for (const el of document.querySelectorAll('[data-ta]')) el.setAttribute('aria-label', t(el.dataset.ta));
  for (const el of document.querySelectorAll('[data-lang]')) el.setAttribute('aria-pressed', el.dataset.lang === lang);
  drawAll();
}

document.querySelector('.langs').addEventListener('click', e => {
  if (!e.target.dataset.lang) return;
  lang = e.target.dataset.lang;
  remember.set('lang', lang);
  translate();
});

/* ---- Messages ----------------------------------------------------------- */

let toastTimer;
function toast(text, { undo, bad } = {}) {
  const box = $('toast'), button = box.querySelector('button');
  box.querySelector('span').textContent = text;
  box.classList.toggle('bad', !!bad);
  button.hidden = !undo;
  button.onclick = () => { box.hidden = true; undo(); };
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, undo || bad ? 8000 : 3000);
}

const showError = e => {
  if (!e.code) console.error(e);
  toast(errorText(e.code), { bad: true });
};

/* ---- Saving ------------------------------------------------------------- */

// Changes go to the server one after another, so quick clicks cannot overtake each other.
let queue = Promise.resolve();
function send(change) {
  const result = queue.then(async () => {
    try {
      return await change();
    } catch (e) {
      if (e.code !== 'login_required' || !await askPassword()) throw e;
      return change();
    }
  });
  queue = result.catch(() => {});
  return result;
}

const waiting = new Map();
/** Shows the change at once, then stores it. If storing fails, the list goes back to what is stored. */
async function change(id, changes) {
  const book = books.get(id);
  put({ ...book, ...changes });
  waiting.set(id, (waiting.get(id) || 0) + 1);
  try {
    const stored = await send(() => store.update(id, changes));
    waiting.set(id, waiting.get(id) - 1);
    if (!waiting.get(id)) put(stored);
    return stored;
  } catch (e) {
    waiting.set(id, waiting.get(id) - 1);
    showError(e);
    await load().catch(() => {});
    return null;
  }
}

function put(book) {
  books.set(book.id, index(book));
  const row = $(`book-${book.id}`);
  if (row) fill(row, book);
  drawFilters();
}

function index(book) {
  book.words = plain([book.title, book.authors, book.publisher, book.year ?? '', book.shelf].join(' '));
  return book;
}

/* ---- List --------------------------------------------------------------- */

const compare = new Intl.Collator('hu', { numeric: true, sensitivity: 'base' }).compare;
const byText = key => (a, b) => (!a[key] - !b[key]) || compare(a[key], b[key]) || compare(a.title, b.title);
const orders = { newest: (a, b) => b.id - a.id, title: byText('title'), authors: byText('authors'), shelf: byText('shelf') };
const filters = { all: () => true, withoutShelf: b => !b.shelf, gone: b => !b.available };

/** Works out the list again. Not called after small edits, so rows never jump away mid-work. */
function refresh() {
  const words = plain($('search').value).split(/\s+/).filter(Boolean);
  shown = [...books.values()]
    .filter(b => filters[filter](b) && words.every(w => b.words.includes(w)))
    .sort(orders[$('sort').value])
    .map(b => b.id);
  limit = PAGE;
  drawAll();
}

function drawAll() {
  $('books').replaceChildren(...shown.slice(0, limit).map(id => fill(newRow(id), books.get(id))));
  drawFilters();
}

function drawFilters() {
  const searching = !!$('search').value.trim();
  $('filters').hidden = !librarian;
  $('filters').replaceChildren(...Object.keys(filters).map(key => {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `filter-${key}`;
    button.setAttribute('aria-pressed', key === filter);
    const count = document.createElement('b');
    count.textContent = [...books.values()].filter(filters[key]).length;
    button.append(t(key), ' ', count);
    button.onclick = () => { filter = key; refresh(); $(`filter-${key}`).focus(); };
    return button;
  }));
  $('found').textContent = searching || !librarian ? t('found', shown.length) : '';
  $('more').hidden = shown.length <= limit;
  $('empty').hidden = shown.length > 0;
  $('empty').textContent = !books.size ? t(librarian ? 'nothingYetLibrarian' : 'nothingYet') : searching ? t('nothingFound') : t('nothingLeft');
  document.querySelector('.heads').hidden = !shown.length || !librarian;
}

function newRow(id) {
  const row = $('row').content.cloneNode(true).firstElementChild;
  row.id = `book-${id}`;
  row.dataset.id = id;
  return row;
}

/** Updates a row in place, so focus and half-typed shelf names survive. */
function fill(row, book) {
  const one = s => row.querySelector(s);
  const label = (el, key) => { el.setAttribute('aria-label', t(key, book)); };
  const many = book.copies > 1;
  row.classList.toggle('gone', !book.available);

  one('.name').textContent = book.title;
  one('.name').disabled = !librarian;
  one('.authors').textContent = book.authors;
  one('.imprint').textContent = [book.publisher, book.year, many && librarian && t('copiesShort', book.copies)].filter(Boolean).join(' · ');

  one('.pick').hidden = one('.edit').hidden = !librarian;
  one('.pick input').checked = selected.has(book.id);
  label(one('.pick input'), 'selectNamed');
  label(one('.edit'), 'editNamed');

  const shelf = one('.shelf input'), tag = one('.shelf > span');
  shelf.hidden = !librarian;
  shelf.placeholder = t('noShelf');
  label(shelf, 'shelfNamed');
  if (document.activeElement !== shelf) shelf.value = book.shelf;
  tag.hidden = librarian || !book.shelf;
  tag.textContent = `${t('shelf')}: ${book.shelf}`;

  const [less, more] = row.querySelectorAll('.many button');
  one('.one').hidden = !librarian || many;
  one('.one').textContent = t(book.available ? 'available' : 'unavailable');
  label(one('.one'), 'toggleNamed');
  one('.many').hidden = !librarian || !many;
  one('.many span').textContent = `${book.available} / ${book.copies}`;
  less.disabled = book.available <= 0;
  more.disabled = book.available >= book.copies;
  label(less, 'lessNamed');
  label(more, 'moreNamed');
  one('.state').hidden = librarian;
  one('.state').textContent = many && book.available ? t('availableOf', book.available, book.copies) : t(book.available ? 'available' : 'unavailable');
  return row;
}

const rowOf = el => el.closest('#books > li');
const bookOf = el => books.get(Number(rowOf(el).dataset.id));

$('search').addEventListener('input', refresh);
$('sort').addEventListener('change', () => { remember.set('sort', $('sort').value); refresh(); });
$('more').addEventListener('click', () => {
  const next = shown[limit];
  limit += PAGE;
  drawAll();
  $(`book-${next}`)?.querySelector('button:enabled')?.focus();
});

$('books').addEventListener('click', e => {
  const button = e.target.closest('button');
  if (!button) return;
  const book = bookOf(button);
  if (button.matches('.name, .edit')) openEditor(book);
  else if (button.matches('.one')) change(book.id, { available: book.available ? 0 : 1 });
  else change(book.id, { available: Math.max(0, Math.min(book.copies, book.available + Number(button.dataset.by))) });
});

function saveShelf(input) {
  const book = bookOf(input), shelf = input.value.trim();
  if (shelf !== book.shelf) change(book.id, { shelf });
}
$('books').addEventListener('change', e => {
  if (e.target.matches('.shelf input')) saveShelf(e.target);
  else pick(e.target);
});
$('books').addEventListener('suggestion', e => saveShelf(e.target));
$('books').addEventListener('keydown', e => {
  if (!e.target.matches('.shelf input')) return;
  if (e.key === 'Enter') {
    const next = rowOf(e.target).nextElementSibling?.querySelector('.shelf input');
    if (next) { next.focus(); next.select(); } else e.target.blur();
  } else if (e.key === 'Escape') {
    e.target.value = bookOf(e.target).shelf;
    e.target.blur();
  }
});

/* ---- Shelving many books at once ---------------------------------------- */

let shift = false;
$('books').addEventListener('click', e => { shift = e.shiftKey; }, true);

function pick(box) {
  const id = bookOf(box).id;
  const from = shown.indexOf(lastPicked), to = shown.indexOf(id);
  const ids = shift && from >= 0 ? shown.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
  for (const one of ids) box.checked ? selected.add(one) : selected.delete(one);
  lastPicked = id;
  drawSelection();
}

function drawSelection() {
  for (const box of document.querySelectorAll('.pick input')) box.checked = selected.has(bookOf(box).id);
  $('bulk').hidden = !selected.size;
  $('bulk-count').textContent = t('selected', selected.size);
}

$('bulk-all').addEventListener('click', () => { selected = new Set(shown); drawSelection(); });
$('bulk-cancel').addEventListener('click', () => { selected.clear(); drawSelection(); });
$('bulk').addEventListener('submit', async e => {
  e.preventDefault();
  const ids = [...selected];
  try {
    const { shelf } = await send(() => store.shelve(ids, $('bulk-shelf').value));
    selected.clear();
    drawSelection();
    for (const id of ids) if (books.has(id)) put({ ...books.get(id), shelf });
    $('bulk-shelf').value = '';
    toast(t('shelved', ids.length, shelf));
  } catch (error) { showError(error); }
});

/* ---- Reading a book form ------------------------------------------------- */

function readForm(form) {
  const field = form.elements, error = form.querySelector('.error');
  const fail = (input, code) => {
    error.textContent = errorText(code);
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return null;
  };
  clearErrors(form);
  const year = field.year.value.trim(), copies = field.copies.value.trim();
  if (!field.title.value.trim()) return fail(field.title, 'invalid_title');
  if (year && !(/^\d{4}$/.test(year) && year >= 1400 && year <= new Date().getFullYear() + 1)) return fail(field.year, 'invalid_year');
  if (!/^\d+$/.test(copies) || Number(copies) < 1) return fail(field.copies, 'invalid_copies');
  return {
    title: field.title.value,
    authors: field.authors.value.replace(/[\s,]+$/, ''),
    publisher: field.publisher.value,
    year: year ? Number(year) : null,
    copies: Number(copies),
  };
}

function clearErrors(form) {
  form.querySelector('.error').textContent = '';
  for (const input of form.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
}

document.addEventListener('click', e => {
  const step = Number(e.target.dataset?.step);
  if (!step) return;
  const input = e.target.parentElement.querySelector('input');
  input.value = Math.max(1, (parseInt(input.value, 10) || 0) + step);
});

/* ---- Adding a book ------------------------------------------------------- */

const addForm = $('add-form');

function openAdd(open) {
  $('add').classList.toggle('open', open);
  $('add-toggle').setAttribute('aria-expanded', open);
  if (open) $('add-name').focus();
}
$('add-toggle').addEventListener('click', () => openAdd(true));

// Enter walks through the fields and saves in the last one.
addForm.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
  e.preventDefault();
  const inputs = [...addForm.querySelectorAll('input')];
  const next = inputs[inputs.indexOf(e.target) + 1];
  if (e.ctrlKey || e.metaKey || !next) addForm.requestSubmit();
  else { next.focus(); next.select(); }
});

let saving = false;
addForm.addEventListener('submit', async e => {
  e.preventDefault();
  if (saving) return;
  const input = readForm(addForm);
  if (!input) return;
  saving = true;
  try {
    const book = await send(() => store.create(input));
    books.set(book.id, index(book));
    shown.unshift(book.id);
    drawFilters();
    const row = fill(newRow(book.id), book);
    row.classList.add('new');
    $('books').prepend(row);
    addForm.reset();
    drawSame();
    toast(t('saved', book));
    $('add-name').focus();
  } catch (error) {
    addForm.querySelector('.error').textContent = errorText(error.code);
  } finally {
    saving = false;
  }
});

/** While the title is typed, books that already start like that can just get one more copy. */
function drawSame() {
  const typed = plain($('add-name').value);
  const same = typed.length < 3 ? [] : [...books.values()]
    .filter(b => plain(b.title).startsWith(typed))
    .sort((a, b) => a.title.length - b.title.length)
    .slice(0, 3);
  $('add-same').replaceChildren(...same.length ? [t('alreadyHave')] : [], ...same.map(book => {
    const line = document.createElement('div'), text = document.createElement('span'), name = document.createElement('b'), button = document.createElement('button');
    name.textContent = book.title;
    text.append(name, [' ', [book.authors, book.year, t('copiesShort', book.copies)].filter(Boolean).join(' · ')].join(''));
    button.type = 'button';
    button.textContent = t('addCopy');
    button.onclick = async () => {
      const now = books.get(book.id);
      addForm.reset();
      clearErrors(addForm);
      drawSame();
      $('add-name').focus();
      const stored = await change(book.id, { copies: now.copies + 1, available: now.available + 1 });
      if (stored) toast(t('copyAdded', stored));
    };
    line.append(text, button);
    return line;
  }));
}
$('add-name').addEventListener('input', drawSame);
addForm.addEventListener('input', () => clearErrors(addForm));

/* ---- Editing a book ------------------------------------------------------ */

const editor = $('edit'), editForm = editor.querySelector('form');
let editing = null;

function openEditor(book) {
  editing = book.id;
  clearErrors(editForm);
  for (const key of ['title', 'authors', 'publisher', 'year', 'copies', 'shelf']) editForm.elements[key].value = book[key] ?? '';
  editor.showModal();
}
editForm.addEventListener('submit', async e => {
  e.preventDefault();
  const input = readForm(editForm);
  if (!input) return;
  try {
    put(await send(() => store.update(editing, { ...input, shelf: editForm.elements.shelf.value })));
    editor.close();
    toast(t('saved', books.get(editing)));
  } catch (error) {
    editForm.querySelector('.error').textContent = errorText(error.code);
  }
});
$('edit-delete').addEventListener('click', async () => {
  const book = books.get(editing);
  try {
    await send(() => store.remove(book.id));
  } catch (error) {
    editForm.querySelector('.error').textContent = errorText(error.code);
    return;
  }
  editor.close();
  books.delete(book.id);
  shown = shown.filter(id => id !== book.id);
  selected.delete(book.id);
  drawAll();
  drawSelection();
  toast(t('deleted', book), {
    undo: async () => {
      try {
        const back = await send(() => store.restore(book.id));
        books.set(back.id, index(back));
        refresh();
      } catch (error) { showError(error); }
    },
  });
});

/* ---- Login --------------------------------------------------------------- */

const auth = $('auth'), authForm = auth.querySelector('form');
let needsSetup = false;

/** Opens the login window; resolves to true once logged in, false if it is closed. */
function askPassword() {
  if (demo) return store.login().then(() => true);
  $('auth-title').textContent = t(needsSetup ? 'setupTitle' : 'loginTitle');
  $('auth-text').textContent = t(needsSetup ? 'setupText' : 'loginText');
  $('auth-repeat-line').hidden = !needsSetup;
  $('auth-password').autocomplete = needsSetup ? 'new-password' : 'current-password';
  authForm.reset();
  authForm.querySelector('.error').textContent = '';
  auth.showModal();
  return new Promise(done => {
    let ok = false;
    authForm.onsubmit = async e => {
      e.preventDefault();
      const password = $('auth-password').value, error = authForm.querySelector('.error');
      if (needsSetup && password !== $('auth-repeat').value) { error.textContent = errorText('password_mismatch'); return; }
      try {
        await (needsSetup ? store.setup(password) : store.login(password));
        needsSetup = false;
        ok = true;
        auth.close();
      } catch (e) { error.textContent = errorText(e.code); }
    };
    auth.onclose = () => { authForm.reset(); done(ok); };
  });
}

for (const button of document.querySelectorAll('[data-close]')) button.addEventListener('click', () => button.closest('dialog').close());

function setLibrarian(is) {
  librarian = is;
  document.body.classList.toggle('visitor', !is);
  $('add').hidden = $('logout-button').hidden = !is;
  $('login-button').hidden = is;
  filter = 'all';
  selected.clear();
  drawSelection();
  $('sort').value = is ? remember.get('sort') || 'newest' : 'title';
  if (!$('sort').value) $('sort').value = 'newest';
  refresh();
}

$('login-button').addEventListener('click', async () => {
  if (!await askPassword()) return;
  setLibrarian(true);
  if (matchMedia('(min-width: 1000px)').matches) $('add-name').focus();
});
$('logout-button').addEventListener('click', async () => {
  try { await store.logout(); setLibrarian(false); } catch (e) { showError(e); }
});

/* ---- Start --------------------------------------------------------------- */

let loadedAt = 0;
async function load() {
  books = new Map((await store.list()).map(b => [b.id, index(b)]));
  loadedAt = Date.now();
  refresh();
}

// Picks up what a colleague added on another computer, but never while something is being typed.
document.addEventListener('visibilitychange', () => {
  const idle = document.activeElement === document.body && !document.querySelector('dialog[open]') && !selected.size;
  if (!document.hidden && idle && Date.now() - loadedAt > 60000) load().catch(() => {});
});

enableSuggestions(kind => {
  const uses = new Map();
  for (const book of books.values()) {
    for (const value of kind === 'authors' ? book.authors.split(',') : [book[kind]]) {
      if (value.trim()) uses.set(value.trim(), (uses.get(value.trim()) || 0) + 1);
    }
  }
  return [...uses].sort((a, b) => b[1] - a[1]).map(([value]) => value);
});

$('demo-note').hidden = !demo;
translate();
try {
  const session = await store.session();
  needsSetup = session.needsSetup;
  await load();
  setLibrarian(session.librarian);
  document.body.classList.add('ready');
  if (needsSetup && await askPassword()) setLibrarian(true);
} catch (e) {
  document.body.classList.add('ready');
  showError(e);
}
