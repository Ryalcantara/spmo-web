// Same cases as spmo-android HistoryTest / spmo-rs `slips_and_tenures`. Run: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSlip, longDate, buildEvents, buildTenures, duration, nameInitials, splitList, excelDate, history } from './history.js';

const d = (y, m, day) => new Date(Date.UTC(y, m - 1, day));

test('slips and tenures', () => {
  const s = parseSlip('240726RBR-ICS');
  assert.deepEqual([s.initials, s.kind, s.precision], ['RBR', 'ICS', 'd']);
  assert.equal(longDate(s.date, 'd'), 'July 26, 2024');
  assert.equal(parseSlip('202601-007RRSP').precision, 'm');
  assert.equal(parseSlip('2026-018RRSP').precision, 'y');
  assert.equal(parseSlip('ICS#160615MHT').initials, 'MHT');
  assert.equal(parseSlip('241399ABC-ICS').date, null); // month 13 isn't a date
  const ev = buildEvents(d(2020, 1, 1), '2019-40601-0001-0101', '240726RBR-ICS', '230106LLB-ARE', '240701LLB-PRS');
  const t = buildTenures(ev, d(2026, 1, 1));
  assert.equal(t.length, 2);
  assert.equal(t[0].initials, 'LLB');
  assert.ok(t[0].closedBy);
  assert.ok(t[1].current);
  assert.equal(duration(d(2020, 1, 1), d(2021, 7, 1)), '1 yr 6 mo');
  assert.equal(nameInitials('RODERICK B. RAMOS'), 'RBR');
  assert.deepEqual(splitList('a, b; a.'), ['a', 'b']);
  assert.deepEqual(excelDate('44306'), d(2021, 4, 20));
});

test('holder names come from employees and slip holders', () => {
  const p = { pn: 'X', par: '240726RBR-ICS', cancelled: '230106LLB-ARE', to: 'RODERICK B. RAMOS' };
  const other = { pn: 'Y', par: '230106LLB-ARE', to: 'LIZA L. BAUTISTA' };
  const h = history(p, [p, other], ['MARIA H. TAN'], d(2026, 1, 1));
  assert.deepEqual(h.tenures.map(t => h.holder(t.initials)), ['LIZA L. BAUTISTA', 'RODERICK B. RAMOS']);
});
