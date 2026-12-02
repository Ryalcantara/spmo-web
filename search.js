// Registry search. Words can come in any order ("cabinet beige"); property numbers match with or without
// dashes ("2021406010055" finds 2021-40601-0055-…). Number hits come before description-only hits.

/** Lowercase, split into words, each with a compact (letters+digits only) form for number matching. */
export const terms = q => q.toLowerCase().split(/\s+/).filter(Boolean).map(t => [t, t.replace(/[^a-z0-9]/g, '')]);

/** Adds the lowercase fields search() reads. */
export function index(r) {
  r._d = (r.desc ?? '').toLowerCase();
  r._n = `${r.pn ?? ''}\n${r.old ?? ''}`.toLowerCase();
  r._k = r._n.replace(/[^a-z0-9\n]/g, '');
  return r;
}

// a compact term only counts as a number when it has a digit and isn't tiny ("2", "i5" would match everything)
const numHit = (r, [t, c]) => r._n.includes(t) || (c.length >= 4 && /\d/.test(c) && r._k.includes(c));

export function search(rows, q) {
  const ts = terms(q);
  if (!ts.length) return rows;
  const num = [], desc = [];
  for (const r of rows) {
    let anyNum = false, ok = true;
    for (const t of ts) {
      if (numHit(r, t)) anyNum = true;
      else if (!r._d.includes(t[0])) { ok = false; break; }
    }
    if (ok) (anyNum ? num : desc).push(r);
  }
  return num.concat(desc);
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** HTML for `text` with every search word wrapped in <mark>. */
export function hl(text, q) {
  const ts = terms(q ?? '').map(([t]) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!ts.length || !text) return esc(text);
  return String(text).split(new RegExp(`(${ts.join('|')})`, 'gi')).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
}
