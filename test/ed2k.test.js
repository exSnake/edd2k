import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEd2k, extractLinks, mergeLinks, formatSize, keyOf } from '../lib/ed2k.js';

const UBUNTU = 'ed2k://|file|ubuntu-24.04.2-desktop-amd64.iso|6343219200|0f1d2a3b4c5d6e7f8091a2b3c4d5e6f7|/';
const DEBIAN = 'ed2k://|file|debian-12.9.0-amd64-netinst.iso|661651456|1A2B3C4D5E6F708192A3B4C5D6E7F809|h=ABCDEF|/';

test('parseEd2k reads name, size and uppercase hash', () => {
  const entry = parseEd2k(UBUNTU);
  assert.equal(entry.name, 'ubuntu-24.04.2-desktop-amd64.iso');
  assert.equal(entry.size, 6343219200);
  assert.equal(entry.hash, '0F1D2A3B4C5D6E7F8091A2B3C4D5E6F7');
  assert.equal(entry.link, UBUNTU);
});

test('parseEd2k decodes url-encoded names and keeps extra params', () => {
  const entry = parseEd2k('ed2k://|file|Big%20Buck%20Bunny.mkv|276134947|2B3C4D5E6F708192A3B4C5D6E7F8091A|/');
  assert.equal(entry.name, 'Big Buck Bunny.mkv');
  assert.ok(parseEd2k(DEBIAN));
});

test('parseEd2k rejects server links and malformed input', () => {
  assert.equal(parseEd2k('ed2k://|server|1.2.3.4|4661|/'), null);
  assert.equal(parseEd2k('ed2k://|file|x|notanumber|0F1D2A3B4C5D6E7F8091A2B3C4D5E6F7|/'), null);
  assert.equal(parseEd2k('ed2k://|file|x|10|SHORTHASH|/'), null);
  assert.equal(parseEd2k(undefined), null);
});

test('extractLinks finds links inside free text and dedupes', () => {
  const text = `Grab these:\n${UBUNTU}\nand ${DEBIAN} again ${UBUNTU}`;
  assert.deepEqual(extractLinks(text), [UBUNTU, DEBIAN]);
});

test('mergeLinks dedupes by hash and size, not by name', () => {
  const a = parseEd2k(UBUNTU);
  const renamed = parseEd2k(UBUNTU.replace('ubuntu-24.04.2-desktop-amd64.iso', 'ubuntu.iso'));
  const b = parseEd2k(DEBIAN);
  const { items, added } = mergeLinks([a], [renamed, b]);
  assert.equal(items.length, 2);
  assert.deepEqual(added.map(keyOf), [keyOf(b)]);
});

test('formatSize picks a readable unit', () => {
  assert.equal(formatSize(6343219200), '6.34 GB');
  assert.equal(formatSize(661651456), '662 MB');
  assert.equal(formatSize(512), '1 KB');
  assert.equal(formatSize(-1), '');
});
