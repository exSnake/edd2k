import { ED2K_FILE_RE, parseEd2k, keyOf, mergeLinks, formatSize } from './lib/ed2k.js';
import { DEFAULT_AMULE, AmuleError, sendLinks } from './lib/amule.js';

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
  sent: new Set(),
  sending: false,
  amuleError: null,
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
  state.settings.amule = { ...DEFAULT_AMULE, ...state.settings.amule };
  state.collected = Array.isArray(data.links) ? data.links : [];
  if (data.ed2kLinks) await migrateLegacy(data.ed2kLinks);
  await loadSent();
}

async function loadSent() {
  const data = await chrome.storage.session?.get('sent');
  state.sent = new Set(data?.sent || []);
}

async function saveSent() {
  await chrome.storage.session?.set({ sent: [...state.sent] });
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

  const closed = await closeIfEnabled(tabs);
  render();
  toast(`Added ${added.length} · ${state.collected.length} collected${closed ? ` · closed ${closed} tab${closed === 1 ? '' : 's'}` : ''}`);
}

async function closeIfEnabled(tabs) {
  if (!state.settings.closeTabs || !tabs.length) return 0;
  const ids = tabs.map((t) => t.id);
  try {
    await chrome.tabs.remove(ids);
  } catch {
    // Tab may already be gone; nothing to undo.
    return 0;
  }
  state.tabs = state.tabs.filter((t) => !ids.includes(t.id));
  return ids.length;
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

/* ---------------- sending ---------------- */

function unsentIn(tab) {
  return tab.entries.filter((e) => !state.sent.has(keyOf(e)));
}

function footerEntries() {
  if (state.view === 'collected') return state.collected;
  return mergeLinks([], state.tabs.flatMap(unsentIn)).items;
}

function tabsHolding(entries) {
  const keys = new Set(entries.map(keyOf));
  return state.tabs.filter((t) => t.entries.some((e) => keys.has(keyOf(e))));
}

async function getSessionToken(base) {
  try {
    const cookie = await chrome.cookies.get({ url: `${base}/auth/session`, name: 'amuleapi_token' });
    return cookie?.value || null;
  } catch {
    return null;
  }
}

async function sendEntries(entries, tabs) {
  if (state.sending || !entries.length) return;
  if (!state.settings.amule.url) return askForAddress();

  state.sending = true;
  state.amuleError = null;
  render();
  try {
    const links = entries.map((e) => e.link);
    const summary = await sendLinks({ ...state.settings.amule, links, getSessionToken });
    await markSent(entries, summary.doneIds);
    await closeIfEnabled(tabs.filter((t) => !unsentIn(t).length));
    if (summary.failed.length) state.amuleError = { message: `aMule: ${summary.failed[0].message}` };
    toast(sentMessage(summary));
  } catch (error) {
    if (!(error instanceof AmuleError)) throw error;
    state.amuleError = describeError(error);
  } finally {
    state.sending = false;
    render();
  }
}

function askForAddress() {
  $('settings').hidden = false;
  $('amule-url').focus();
  toast('Set your aMule Web address first');
}

async function markSent(entries, doneIds) {
  const done = new Set(doneIds);
  const keys = new Set(entries.filter((e) => done.has(e.link)).map(keyOf));
  keys.forEach((key) => state.sent.add(key));
  state.collected = state.collected.filter((e) => !keys.has(keyOf(e)));
  await Promise.all([saveSent(), saveCollected()]);
}

function sentMessage({ added, alreadyShared, failed }) {
  const parts = [`Sent ${added} to eMule`];
  if (alreadyShared) parts.push(`${alreadyShared} already there`);
  if (failed.length) parts.push(`${failed.length} refused`);
  return parts.join(' · ');
}

function describeError({ status, code, message }) {
  if (code === 'not_configured') return { message: 'Set your aMule Web address in settings.' };
  if (code === 'signed_out' || status === 401) {
    return { message: 'Sign in to aMule Web, or set the admin password in settings.', signIn: true };
  }
  if (status === 403) return { message: 'aMule refused: this password is read-only (guest).' };
  if (status === 429) return { message: 'aMule is rate limiting this browser. Try again in a few minutes.' };
  if (code === 'network') return { message: `Can't reach aMule Web at ${state.settings.amule.url}.` };
  return { message: `aMule: ${message}` };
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
  const notices = [];
  if (state.skipped) notices.push(`${state.skipped} tab${state.skipped === 1 ? '' : 's'} skipped (chrome://, Web Store, PDF). Links there can't be read.`);
  if (state.thanked) notices.push(`Clicked "thanks" on ${state.thanked} tab${state.thanked === 1 ? '' : 's'}; they are reloading. Rescan in a moment.`);
  const lines = [];
  if (state.amuleError) lines.push(renderAmuleError(state.amuleError));
  if (notices.length) lines.push(el('div', { text: notices.join(' ') }));
  banner.hidden = lines.length === 0;
  banner.className = `banner ${state.amuleError ? 'err' : 'warn'}`;
  banner.replaceChildren(...lines);
}

function renderAmuleError({ message, signIn }) {
  const open = () => chrome.tabs.create({ url: state.settings.amule.url });
  return el('div', { role: 'alert' }, [
    message,
    signIn && ' ',
    signIn && el('button', { class: 'link', text: 'Open aMule Web', onclick: open }),
  ]);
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
  const unsent = unsentIn(tab);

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
    renderTabSend(tab, unsent),
  ]);

  const rows = el('div', { class: 'rows' }, tab.entries.map((entry) => {
    const added = have.has(keyOf(entry));
    return el('div', { class: 'row' }, [
      el('div', { class: `name${state.sent.has(keyOf(entry)) ? ' sent' : ''}`, text: entry.name, title: entry.name }),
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

function renderTabSend(tab, unsent) {
  const button = el('button', {
    class: `btn btn-secondary small${unsent.length ? '' : ' done'}`,
    text: unsent.length ? 'Send' : '✓ Sent',
    onclick: (e) => { e.stopPropagation(); sendEntries(unsent, [tab]); },
  });
  button.disabled = state.sending;
  return button;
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
  renderSend();
  renderAddAll();

  const n = state.collected.length;
  $('copy').hidden = state.view !== 'collected';
  $('copy').textContent = n ? `Copy ${n}` : 'Copy';
  $('copy').disabled = n === 0;
  for (const id of ['menu-copy', 'menu-export', 'menu-clear']) $(id).disabled = n === 0;
}

function renderSend() {
  const n = footerEntries().length;
  $('send').textContent = state.sending ? 'Sending…' : `Send ${n} to eMule`;
  $('send').disabled = n === 0 || state.scanning || state.sending;
}

function renderAddAll() {
  const addAll = $('add-all');
  const found = state.tabs.reduce((n, t) => n + t.entries.length, 0);
  const remaining = state.tabs.reduce((n, t) => n + remainingIn(t).length, 0);

  addAll.hidden = state.view !== 'tabs' || !found;
  addAll.disabled = remaining === 0 || state.scanning;
  addAll.textContent = remaining ? `Add ${remaining}` : '✓ Added';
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
  bindAmuleSettings();

  $('add-all').addEventListener('click', () => {
    const tabs = state.tabs.filter((t) => remainingIn(t).length);
    addEntries(tabs.flatMap(remainingIn), tabs);
  });
  $('copy').addEventListener('click', copyCollected);
  $('send').addEventListener('click', () => {
    const entries = footerEntries();
    sendEntries(entries, tabsHolding(entries));
  });

  $('more').addEventListener('click', (e) => { e.stopPropagation(); setMenu($('menu').hidden); });
  $('menu-copy').addEventListener('click', () => { setMenu(false); copyCollected(); });
  $('menu-export').addEventListener('click', () => { setMenu(false); exportCollection(); });
  $('menu-clear').addEventListener('click', () => { setMenu(false); clearCollected(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('#menu')) setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
}

function bindAmuleSettings() {
  const { amule } = state.settings;
  $('amule-url').value = amule.url;
  $('amule-password').value = amule.password;
  $('amule-url').addEventListener('input',(e) => { amule.url = e.target.value.trim(); saveSettings(); });
  $('amule-password').addEventListener('input',(e) => { amule.password = e.target.value; saveSettings(); });
}

async function main() {
  await loadState();
  bind();
  render();
  await scan();
}

main();
