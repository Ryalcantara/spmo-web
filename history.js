// Port of spmo-android History.kt (itself a port of spmo-rs core/src/history.rs).
// Custody is rebuilt from the slip codes on the row ("240726RBR-ICS" = 2024-07-26, RBR, ICS); there is no history table.

const DAY = 864e5;

/** "a, b; c." -> [a, b, c], de-duplicated, first-seen order. */
export const splitList = v =>
  [...new Set((v ?? '').split(/[,;]/).map(s => s.trim().replace(/\.+$/, '')).filter(Boolean))];

/** UTC date, or null when the parts aren't a real day. */
const mk = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t : null;
};

const SLIP_RE = [
  /^(\d{2})(\d{2})(\d{2})([A-Z]{2,4})-?(ICS|PAR|ARE|ITR|PRS|RRSP)\b/,
  /^(ICS|PAR|ARE)#(\d{2})(\d{2})(\d{2})([A-Z]{2,4})?$/,
  /^(\d{4})(\d{2})-\d+(RRSP|PRS|ITR)$/,
  /^(\d{4})-\d+(RRSP|PRS|ITR)$/,
  /ICS|PAR|ARE|ITR|PRS|RRSP/,
];

/** precision: 'd' exact day, 'm' month only, 'y' year only. */
export function parseSlip(code) {
  let g;
  if ((g = code.match(SLIP_RE[0]))) return { code, date: mk(2000 + +g[1], +g[2], +g[3]), precision: 'd', initials: g[4], kind: g[5] };
  if ((g = code.match(SLIP_RE[1]))) return { code, date: mk(2000 + +g[2], +g[3], +g[4]), precision: 'd', initials: g[5] || null, kind: g[1] };
  if ((g = code.match(SLIP_RE[2]))) return { code, date: mk(+g[1], +g[2], 1), precision: 'm', initials: null, kind: g[3] };
  if ((g = code.match(SLIP_RE[3]))) return { code, date: mk(+g[1], 1, 1), precision: 'y', initials: null, kind: g[2] };
  return { code, date: null, precision: 'd', initials: null, kind: code.match(SLIP_RE[4])?.[0] ?? null };
}

const ORDER = { acquired: 0, old: 1, transfer: 2, return: 2, cancelled: 3, issued: 4 };

export function buildEvents(acquired, oldNumbers, current, cancelled, returns) {
  const ev = [];
  const slip = (kind, s) => ev.push({ kind, date: s.date, precision: s.precision, slip: s });
  if (acquired) ev.push({ kind: 'acquired', date: acquired, precision: 'd' });
  for (const n of splitList(oldNumbers)) {
    const y = /^\d{4}/.test(n) ? +n.slice(0, 4) : 0;
    ev.push({ kind: 'old', date: y > 1900 ? mk(y, 1, 1) : null, precision: 'y', oldNumber: n });
  }
  for (const c of splitList(returns)) { const s = parseSlip(c); slip(s.kind === 'ITR' ? 'transfer' : 'return', s); }
  for (const c of splitList(cancelled)) slip('cancelled', parseSlip(c));
  if (current) slip('issued', parseSlip(current));
  // undated last, same-day order by kind (sort is stable)
  return ev.sort((a, b) =>
    (a.date && b.date ? a.date - b.date : a.date ? -1 : b.date ? 1 : 0) || ORDER[a.kind] - ORDER[b.kind]);
}

export function buildTenures(events, today) {
  const out = [];
  for (const e of events) {
    const s = e.slip, last = out.at(-1);
    if (!e.date || !s) continue;
    if (e.kind === 'issued' || e.kind === 'cancelled') {
      if (last && !last.closedBy) {
        if (last.initials === s.initials) { last.slips.push(s); continue; }
        last.end = e.date;
      }
      out.push({ initials: s.initials, start: e.date, end: e.date, current: false, slips: [s], closedBy: null });
    } else if ((e.kind === 'return' || e.kind === 'transfer') && last && !last.closedBy) {
      last.end = e.date;
      last.closedBy = s;
    }
  }
  const last = out.at(-1);
  if (last && !last.closedBy) { last.current = true; last.end = today; }
  for (const t of out) if (t.end < t.start) t.end = new Date(+t.start + DAY);
  return out;
}

/** "RODERICK B. RAMOS" -> "RBR". */
export const nameInitials = name =>
  name.split(/\s+/).filter(w => /^[a-z]/i.test(w)).map(w => w[0].toUpperCase()).join('');

export function duration(from, to) {
  const months = Math.max(0, Math.round((to - from) / 2629746e3));
  const y = Math.floor(months / 12), m = months % 12;
  return y === 0 ? `${Math.max(m, 1)} mo` : m === 0 ? `${y} yr` : `${y} yr ${m} mo`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function longDate(d, precision) {
  if (!d) return 'Date not recorded';
  const mo = MONTHS[d.getUTCMonth()], y = d.getUTCFullYear();
  return precision === 'y' ? `Around ${y}` : precision === 'm' ? `${mo} ${y}` : `${mo} ${d.getUTCDate()}, ${y}`;
}

export const monthYear = d => `${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;

/** Excel serial day (the registry's date format) -> date. */
export const excelDate = serial => {
  const n = parseFloat(serial);
  return Number.isFinite(n) ? new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * DAY) : null;
};

const SLIP_INITIALS = /^\d{6}([A-Z]{2,4})-/;

/** Custody of row `p`; `rows` is the whole registry, `employees` a list of names. */
export function history(p, rows, employees, today = new Date()) {
  const byIni = {};
  for (const n of employees) (byIni[nameInitials(n)] ??= []).push(n);
  // initials -> name, only where the initials are unambiguous among employees
  const names = {};
  for (const [k, v] of Object.entries(byIni)) if (v.length === 1) names[k] = v[0];
  // whoever currently holds another item on one of these slips names that slip's initials
  const codes = new Set([...splitList(p.par), ...splitList(p.cancelled), ...splitList(p.returns)]);
  for (const r of rows) {
    const m = r.to && codes.has(r.par) && r.par.match(SLIP_INITIALS);
    if (m) names[m[1]] = r.to;
  }
  const m = p.to && p.par?.match(SLIP_INITIALS);
  if (m) names[m[1]] = p.to;

  const events = buildEvents(excelDate(p.date), p.old, p.par, p.cancelled, p.returns);
  return { events, tenures: buildTenures(events, today), holder: i => (i == null ? 'Unknown holder' : names[i] ?? i) };
}
