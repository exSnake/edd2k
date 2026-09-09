import { ED2K_FILE_RE, parseEd2k, keyOf, mergeLinks, formatSize } from './lib/ed2k.js';

const DEFAULT_SETTINGS = { closeTabs: false, autoThanks: false };
const TOAST_MS = 1800;

const state = {
  view: 'tabs',
  tabs: [],
  skipped: 0,
  thanked: 0,
  scanning: false,
  open: new Set(),
  collected: [],
  settings: { ...DEFAULT_SETTINGS },
};

const $ = (id) => document.getElementById(id);

// Runs inside each tab, so it must be self-contained: no imports, no closures.
function scanPage(reSource, autoThanks) {
  const re = new RegExp(reSource, 'g');
  const found = new Set();
  const anchors = [...document.querySelectorAll('a[href]')];
  for (const a of anchors) {
    const href = (a.getAttribute('href') || '').trim();
    if (/^ed2k:\/\//i.test(href)) found.add(href);
  }
  const text = document.body ? document.body.innerText : '';
  for (const match of text.matchAll(re)) found.add(match[0]);

  let thanked = false;
  if (autoThanks && found.size === 0 && window === window.top) {
    const thanks = anchors.find((a) => {
      const img = a.querySelector('img');
      return /ringrazia|thank/i.test(`${img ? img.alt : ''} ${a.textContent}`);
    });
    if (thanks) {
      thanked = true;
      setTimeout(() => location.assign(thanks.href), 100);
    }
  }
  return { links: [...found], thanked };
}

/* ---------------- storage ---------------- */

async function loadState() {
  const data = await chrome.storage.local.get(['links', 'settings', 'ed2kLinks']);
  state.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  state.collected = Array.isArray(data.links) ? data.links : [];
  if (data.ed2kLinks) await migrateLegacy(data.ed2kLinks);
}

// Version 1 stored a JSON string of raw links under a different key.
async function migrateLegacy(raw) {
  try {
    const entries = JSON.parse(raw).map(parseEd2k).filter(Boolean);
    state.collected = mergeLinks(state.collected, entries).items;
  } catch {
    // Unreadable legacy data is not worth blocking the popup for.
  }
  await chrome.storage.local.remove('ed2kLinks');
  await saveCollected();
}

function saveCollected() {
  return chrome.storage.local.set({ links: state.collected });
}

function saveSettings() {
  return chrome.storage.local.set({ settings: state.settings });
}

/* ---------------- scanning ---------------- */

async function scan() {
  state.scanning = true;
  $('rescan').classList.add('busy');
  render();

  const tabs = await chrome.tabs.query({ currentWindow: true });
  const results = await Promise.all(tabs.map(scanTab));

  state.tabs = results.filter((r) => !r.skipped);
  state.skipped = results.length - state.tabs.length;
  state.thanked = state.tabs.filter((t) => t.thanked).length;
  if (state.open.size === 0) {
    state.tabs.filter((t) => t.entries.length).slice(0, 2).forEach((t) => state.open.add(t.id));
  }
  state.scanning = false;
  $('rescan').classList.remove('busy');
  render();
}

async function scanTab(tab) {
  const base = { id: tab.id, title: tab.title || tab.url || 'Untitled tab', url: tab.url || '', host: hostOf(tab.url) };
  if (!/^https?:/i.test(base.url)) return { ...base, skipped: true };
  try {
    const frames = await executeScan(tab.id);
    const links = new Set();
    let thanked = false;
    for (const frame of frames) {
      if (!frame || !frame.result) continue;
      frame.result.links.forEach((l) => links.add(l));
      thanked = thanked || frame.result.thanked;
    }
    const entries = mergeLinks([], [...links].map(parseEd2k).filter(Boolean)).items;
    return { ...base, entries, thanked };
  } catch {
    return { ...base, skipped: true };
  }
}

// A single blocked iframe can make the all-frames call reject, so retry on the top frame.
async function executeScan(tabId) {
  const args = [ED2K_FILE_RE.source, state.settings.autoThanks];
  try {
    return await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: scanPage, args });
  } catch {
    return chrome.scripting.executeScript({ target: { tabId }, func: scanPage, args });
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/* ---------------- collected ---------------- */

function collectedKeys() {
  return new Set(state.collected.map(keyOf));
}

function remainingIn(tab) {
  const have = collectedKeys();
  return tab.entries.filter((e) => !have.has(keyOf(e)));
}

async function addEntries(entries, tabs) {
  const stamped = entries.map((e) => ({ ...e, source: sourceOf(e, tabs), addedAt: Date.now() }));
  const { items, added } = mergeLinks(state.collected, stamped);
  state.collected = items;
  await saveCollected();

  let closed = 0;
  if (state.settings.closeTabs && tabs.length) {
    const ids = tabs.map((t) => t.id);
    try {
      await chrome.tabs.remove(ids);
      state.tabs = state.tabs.filter((t) => !ids.includes(t.id));
      closed = ids.length;
    } catch {
      // Tab may already be gone; nothing to undo.
    }
  }
  render();
  toast(`Added ${added.length} · ${state.collected.length} collected${closed ? ` · closed ${closed} tab${closed === 1 ? '' : 's'}` : ''}`);
}

function sourceOf(entry, tabs) {
  const tab = tabs.find((t) => t.entries.some((e) => keyOf(e) === keyOf(entry)));
  return tab ? { title: tab.title, url: tab.url } : null;
}

async function removeEntry(key) {
  state.collected = state.collected.filter((e) => keyOf(e) !== key);
  await saveCollected();
  render();
}

async function clearCollected() {
  state.collected = [];
  await saveCollected();
  render();
  toast('Cleared');
}

/* ---------------- output ---------------- */

async function copyCollected() {
  if (!state.collected.length) return;
  await navigator.clipboard.writeText(state.collected.map((e) => e.link).join('\n'));
  toast(`Copied ${state.collected.length} link${state.collected.length === 1 ? '' : 's'}`);
}

function exportCollection() {
  if (!state.collected.length) return;
  const blob = new Blob([state.collected.map((e) => e.link).join('\r\n') + '\r\n'], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `edd2k-${new Date().toISOString().slice(0, 10)}.emulecollection`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Downloaded .emulecollection');
}

// Chrome asks once per link unless the user allows the ed2k handler permanently.
async function sendToEmule() {
  if (!state.collected.length) return;
  for (const entry of state.collected) {
    const a = document.createElement('a');
    a.href = entry.link;
    a.click();
    await new Promise((r) => setTimeout(r, 250));
  }
  toast(`Sent ${state.collected.length} link${state.collected.length === 1 ? '' : 's'} to your ed2k client`);
}

/* ---------------- rendering ---------------- */

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

function render() {
  renderBanner();
  renderNav();
  renderTabsPane();
  renderCollectedPane();
  renderFooter();
}

function renderBanner() {
  const banner = $('banner');
  const parts = [];
  if (state.skipped) parts.push(`${state.skipped} tab${state.skipped === 1 ? '' : 's'} skipped (chrome://, Web Store, PDF). Links there can't be read.`);
  if (state.thanked) parts.push(`Clicked "thanks" on ${state.thanked} tab${state.thanked === 1 ? '' : 's'}; they are reloading. Rescan in a moment.`);
  banner.hidden = parts.length === 0;
  banner.className = 'banner warn';
  banner.textContent = parts.join(' ');
}

function renderNav() {
  const found = state.tabs.reduce((n, t) => n + t.entries.length, 0);
  $('cnt-tabs').textContent = String(found);
  $('cnt-collected').textContent = String(state.collected.length);
  for (const view of ['tabs', 'collected']) {
    const on = state.view === view;
    $(`tab-${view}`).classList.toggle('on', on);
    $(`tab-${view}`).setAttribute('aria-selected', String(on));
    $(`pane-${view}`).classList.toggle('on', on);
  }
}

function renderTabsPane() {
  const pane = $('pane-tabs');
  pane.replaceChildren();

  if (state.scanning) {
    pane.append(el('div', { class: 'empty' }, [el('span', { class: 'spin' }), ` Scanning ${state.tabs.length || 'open'} tabs…`]));
    return;
  }
  const withLinks = state.tabs.filter((t) => t.entries.length);
  const without = state.tabs.filter((t) => !t.entries.length);
  const found = withLinks.reduce((n, t) => n + t.entries.length, 0);

  if (!found) {
    pane.append(el('div', { class: 'empty' }, [
      el('div', { class: 'glyph', text: '🔍' }),
      el('strong', { text: `No ed2k links in ${state.tabs.length} open tab${state.tabs.length === 1 ? '' : 's'}` }),
      'Open the threads you want to grab from and press ⟳.',
    ]));
    return;
  }

  pane.append(el('div', { class: 'scanline' }, [
    `${found} link${found === 1 ? '' : 's'} in ${withLinks.length} of ${state.tabs.length} tabs`,
    el('span', { class: 'spacer' }),
    el('button', { class: 'link', text: 'Expand', onclick: () => setOpen(withLinks.map((t) => t.id)) }),
    '·',
    el('button', { class: 'link', text: 'Collapse', onclick: () => setOpen([]) }),
  ]));

  const list = el('div', { class: 'list' });
  for (const tab of withLinks) list.append(renderTabGroup(tab));
  if (without.length) {
    list.append(el('div', { class: 'skipped', text: `${without.length} tab${without.length === 1 ? '' : 's'} without links: ${without.map((t) => shortTitle(t.title)).join(', ')}` }));
  }
  pane.append(list);
}

function renderTabGroup(tab) {
  const remaining = remainingIn(tab);
  const bytes = tab.entries.reduce((s, e) => s + e.size, 0);
  const isOpen = state.open.has(tab.id);
  const have = collectedKeys();

  const addLabel = remaining.length ? `+ Add ${remaining.length === tab.entries.length ? 'all' : remaining.length}` : '✓ Added';
  const header = el('div', { class: 'tabhd', onclick: () => toggleOpen(tab.id) }, [
    el('span', { class: 'chev', text: '▶' }),
    el('div', { class: 'ttl' }, [el('div', { class: 't', text: tab.title, title: tab.title }), el('div', { class: 's', text: tab.host })]),
    el('span', { class: 'n', text: `${tab.entries.length} · ${formatSize(bytes)}` }),
    el('button', {
      class: `btn btn-secondary small${remaining.length ? '' : ' done'}`,
      text: addLabel,
      onclick: (e) => { e.stopPropagation(); addEntries(remaining, [tab]); },
    }),
  ]);

  const rows = el('div', { class: 'rows' }, tab.entries.map((entry) => {
    const added = have.has(keyOf(entry));
    return el('div', { class: 'row' }, [
      el('div', { class: 'name', text: entry.name, title: entry.name }),
      el('span', { class: 'size', text: formatSize(entry.size) }),
      el('button', {
        class: `btn btn-secondary small${added ? ' done' : ''}`,
        text: added ? '✓' : '+',
        'aria-label': added ? 'Already collected' : 'Add to collected',
        onclick: () => addEntries([entry], [tab]),
      }),
    ]);
  }));

  return el('div', { class: `tabgrp${isOpen ? ' open' : ''}` }, [header, rows]);
}

function renderCollectedPane() {
  const pane = $('pane-collected');
  pane.replaceChildren();

  if (!state.collected.length) {
    pane.append(el('div', { class: 'empty' }, [
      el('div', { class: 'glyph', text: '⤓' }),
      el('strong', { text: 'Nothing collected yet' }),
      'Add links from your open tabs; they stay here while you browse.',
    ]));
    return;
  }

  const groups = new Map();
  for (const entry of state.collected) {
    const label = entry.source ? entry.source.title : 'Earlier sessions';
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(entry);
  }

  const list = el('div', { class: 'list' });
  for (const [label, entries] of groups) {
    list.append(el('div', { class: 'group', title: label }, [el('span', { class: 'dot' }), label]));
    for (const entry of entries) {
      list.append(el('div', { class: 'row' }, [
        el('div', { class: 'name', text: entry.name, title: entry.link }),
        el('span', { class: 'size', text: formatSize(entry.size) }),
        el('button', { class: 'iconbtn', text: '×', title: 'Remove', 'aria-label': `Remove ${entry.name}`, onclick: () => removeEntry(keyOf(entry)) }),
      ]));
    }
  }
  pane.append(list);
}

function renderFooter() {
  const addAll = $('add-all');
  const found = state.tabs.reduce((n, t) => n + t.entries.length, 0);
  const remaining = state.tabs.reduce((n, t) => n + remainingIn(t).length, 0);

  addAll.hidden = state.view !== 'tabs';
  addAll.disabled = remaining === 0 || state.scanning;
  addAll.textContent = remaining
    ? `Add ${remaining === found ? `all ${remaining}` : remaining} to collected`
    : (found ? '✓ All added' : 'Nothing to add');

  const n = state.collected.length;
  $('copy').textContent = n ? `Copy ${n}` : 'Copy';
  $('copy').disabled = n === 0;
  for (const id of ['menu-copy', 'menu-export', 'menu-send', 'menu-clear']) $(id).disabled = n === 0;
}

function shortTitle(title) {
  return title.split(/\s[–|-]\s/)[0].slice(0, 30);
}

function setOpen(ids) {
  state.open = new Set(ids);
  render();
}

function toggleOpen(id) {
  if (state.open.has(id)) state.open.delete(id);
  else state.open.add(id);
  render();
}

let toastTimer;
function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), TOAST_MS);
}

function setMenu(open) {
  $('menu').hidden = !open;
  $('more').setAttribute('aria-expanded', String(open));
}

/* ---------------- wiring ---------------- */

function bind() {
  $('tab-tabs').addEventListener('click', () => { state.view = 'tabs'; render(); });
  $('tab-collected').addEventListener('click', () => { state.view = 'collected'; render(); });
  $('rescan').addEventListener('click', scan);
  $('settings-toggle').addEventListener('click', () => { $('settings').hidden = !$('settings').hidden; });

  $('opt-close-tabs').checked = state.settings.closeTabs;
  $('opt-auto-thanks').checked = state.settings.autoThanks;
  $('opt-close-tabs').addEventListener('change', (e) => { state.settings.closeTabs = e.target.checked; saveSettings(); });
  $('opt-auto-thanks').addEventListener('change', (e) => { state.settings.autoThanks = e.target.checked; saveSettings(); });

  $('add-all').addEventListener('click', () => {
    const tabs = state.tabs.filter((t) => remainingIn(t).length);
    addEntries(tabs.flatMap(remainingIn), tabs);
  });
  $('copy').addEventListener('click', copyCollected);

  $('more').addEventListener('click', (e) => { e.stopPropagation(); setMenu($('menu').hidden); });
  $('menu-copy').addEventListener('click', () => { setMenu(false); copyCollected(); });
  $('menu-export').addEventListener('click', () => { setMenu(false); exportCollection(); });
  $('menu-send').addEventListener('click', () => { setMenu(false); sendToEmule(); });
  $('menu-clear').addEventListener('click', () => { setMenu(false); clearCollected(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('#menu')) setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
}

async function main() {
  await loadState();
  bind();
  render();
  await scan();
}

main();
