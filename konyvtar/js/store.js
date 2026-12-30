// Talks to the PHP API. demo-store.js offers the same functions without a server.
export class StoreError extends Error {
  constructor(code) { super(code); this.code = code; }
}

async function request(action, body) {
  let response, data;
  try {
    response = await fetch(`api/?do=${action}`, body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Konyvtar': '1' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new StoreError('offline');
  }
  try { data = await response.json(); } catch { throw new StoreError('other'); }
  if (!response.ok) throw new StoreError(data.error || 'other');
  return data;
}

export const store = {
  session: () => request('session'),
  setup: password => request('setup', { password }),
  login: password => request('login', { password }),
  logout: () => request('logout', {}),
  list: () => request('books'),
  create: book => request('create', book),
  update: (id, changes) => request('update', { id, changes }),
  shelve: (ids, shelf) => request('shelve', { ids, shelf }),
  remove: id => request('delete', { id }),
  restore: id => request('restore', { id }),
};
