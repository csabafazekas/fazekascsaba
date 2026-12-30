// Trial mode: sample books kept in this browser, no server and no password.
const KEY = 'konyvtar-demo';
const samples = [
  ['Egri csillagok', 'Gárdonyi Géza', 'Móra', 1987, 12, 9, 'A3'],
  ['A Pál utcai fiúk', 'Molnár Ferenc', 'Móra', 1998, 15, 15, 'A3'],
  ['Légy jó mindhalálig', 'Móricz Zsigmond', 'Szépirodalmi', 1974, 4, 4, 'A4'],
  ['Tüskevár', 'Fekete István', 'Móra', 1983, 6, 5, 'A2'],
  ['János vitéz', 'Petőfi Sándor', 'Osiris', 2001, 20, 0, 'A5'],
  ['Az arany ember', 'Jókai Mór', 'Európa', 2004, 3, 3, 'A4'],
  ['Prostonárodné slovenské povesti', 'Pavol Dobšinský', 'Tatran', 1966, 1, 1, 'S1'],
  ['A kis herceg', 'Antoine de Saint-Exupéry', 'Móra', 1994, 2, 2, 'B1'],
  ['Harry Potter és a bölcsek köve', 'J. K. Rowling', 'Animus', 2000, 2, 1, 'B2'],
  ['Grimm legszebb meséi', 'Jacob Grimm, Wilhelm Grimm', 'Móra', 1976, 1, 0, 'B1'],
  ['Abigél', 'Szabó Magda', 'Móra', 1990, 1, 1, ''],
  ['Kincskereső kisködmön', 'Móra Ferenc', 'Osiris', 1999, 8, 8, ''],
  ['Tajomný ostrov', 'Jules Verne', 'Mladé letá', 1970, 1, 1, ''],
];

let books = samples.map(([title, authors, publisher, year, copies, available, shelf], i) =>
  ({ id: i + 1, title, authors, publisher, year, copies, available, shelf }));
let removed = [];
let librarian = true;

try { books = JSON.parse(localStorage.getItem(KEY)) || books; } catch { /* keep the samples */ }

function keep(result) {
  try { localStorage.setItem(KEY, JSON.stringify(books)); } catch { /* lasts until the page closes */ }
  return structuredClone(result);
}
const find = id => books.find(b => b.id === id);
const tidy = b => {
  for (const key of ['title', 'authors', 'publisher', 'shelf']) b[key] = b[key].replace(/\s+/g, ' ').trim();
  return b;
};

export const store = {
  session: async () => ({ needsSetup: false, librarian }),
  login: async () => { librarian = true; },
  logout: async () => { librarian = false; },
  list: async () => structuredClone(books),
  async create(book) {
    const id = Math.max(0, ...books.map(b => b.id), ...removed.map(b => b.id)) + 1;
    const added = tidy({ authors: '', publisher: '', year: null, copies: 1, shelf: '', ...book, id });
    added.available = added.copies;
    books.push(added);
    return keep(added);
  },
  async update(id, changes) {
    const book = find(id);
    const copies = changes.copies ?? book.copies;
    const available = changes.available ?? book.available + copies - book.copies;
    tidy(Object.assign(book, changes, { copies, available: Math.max(0, Math.min(copies, available)) }));
    return keep(book);
  },
  async shelve(ids, shelf) {
    for (const id of ids) find(id).shelf = shelf.trim();
    return keep({ shelf: shelf.trim() });
  },
  async remove(id) {
    removed.push(find(id));
    books = books.filter(b => b.id !== id);
    return keep({ id });
  },
  async restore(id) {
    const book = removed.find(b => b.id === id);
    removed = removed.filter(b => b.id !== id);
    books.push(book);
    return keep(book);
  },
};
