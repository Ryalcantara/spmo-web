import test from 'node:test';
import assert from 'node:assert/strict';
import { search, index, hl } from './search.js';

const rows = [
  { desc: 'Steel filing cabinet, Color: beige, 4 drawers', pn: '2019-40601-0055-010202', old: '2019-40601-0209-1003I' },
  { desc: 'Laptop, Acer Travelmate', pn: '2021-40503-2009-010202', old: null },
  { desc: 'Filing cabinet, grey', pn: '2021-40601-1003-010202', old: null },
].map(index);
const descs = q => search(rows, q).map(r => r.desc.split(',')[0]);

test('words in any order', () => {
  assert.deepEqual(descs('cabinet beige'), ['Steel filing cabinet']);
  assert.deepEqual(descs('BEIGE   steel'), ['Steel filing cabinet']);
  assert.deepEqual(descs('cabinet pink'), []);
});

test('numbers with or without dashes, number hits first', () => {
  assert.deepEqual(descs('2019406010055'), ['Steel filing cabinet']);
  assert.deepEqual(descs('0055 010202'), ['Steel filing cabinet']);
  assert.deepEqual(descs('1003'), ['Steel filing cabinet', 'Filing cabinet']); // old no. and current no.
  assert.equal(search(rows, '').length, 3);
});

test('highlight every word, escape the rest', () => {
  assert.equal(hl('Steel <b> cabinet', 'cabinet steel'), '<mark>Steel</mark> &#60;b&#62; <mark>cabinet</mark>');
  assert.equal(hl('a.b', '.'), 'a<mark>.</mark>b');
  assert.equal(hl(null, 'x'), '');
});
