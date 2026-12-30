// Suggests values already used in the catalogue, under any field marked data-suggest.
import { plain } from './plain.js';

const MAX = 6;

/** @param values (kind) => array of known values, most used first */
export function enableSuggestions(values) {
  let input = null, list = null, active = -1;

  const parts = field => {
    // Authors are a comma-separated list: only the name being typed is completed.
    if (field.dataset.suggest !== 'authors') return ['', field.value];
    const cut = field.value.lastIndexOf(',') + 1;
    return [field.value.slice(0, cut), field.value.slice(cut)];
  };

  function close() {
    list?.remove();
    input?.setAttribute('aria-expanded', 'false');
    input?.removeAttribute('aria-activedescendant');
    list = null;
    active = -1;
  }

  function choose(text) {
    const [before] = parts(input);
    input.value = before ? `${before} ${text}` : text;
    close();
    input.dispatchEvent(new Event('suggestion', { bubbles: true }));
  }

  function mark(index) {
    active = (index + list.children.length) % list.children.length;
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', i === active));
    input.setAttribute('aria-activedescendant', list.children[active].id);
  }

  function open(field) {
    close();
    input = field;
    const typed = plain(parts(field)[1]);
    if (!typed) return;
    const starts = [], inside = [];
    for (const value of values(field.dataset.suggest)) {
      const text = plain(value);
      if (text === typed) continue;
      if (text.startsWith(typed)) starts.push(value);
      else if (text.includes(' ' + typed)) inside.push(value);
    }
    const found = [...starts, ...inside].slice(0, MAX);
    if (!found.length) return;
    list = document.createElement('ul');
    list.className = 'options';
    list.id = 'suggestions';
    list.setAttribute('role', 'listbox');
    list.append(...found.map((value, i) => {
      const li = document.createElement('li');
      li.id = `suggestion-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      li.textContent = value;
      li.addEventListener('pointerdown', e => { e.preventDefault(); choose(value); });
      return li;
    }));
    field.after(list);
    field.setAttribute('role', 'combobox');
    field.setAttribute('aria-expanded', 'true');
    field.setAttribute('aria-controls', 'suggestions');
  }

  document.addEventListener('input', e => { if (e.isTrusted && e.target.dataset?.suggest) open(e.target); });
  document.addEventListener('focusout', close);
  // Capture phase: an Enter that picks a suggestion must not also submit or move on.
  document.addEventListener('keydown', e => {
    if (!list || e.target !== input) return;
    if (e.key === 'ArrowDown') mark(active + 1);
    else if (e.key === 'ArrowUp') mark(active < 0 ? -1 : active - 1);
    else if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && active >= 0) choose(list.children[active].textContent);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
}
