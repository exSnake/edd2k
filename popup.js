import { ED2K_FILE_RE, parseEd2k, keyOf, uniqueLinks, formatSize } from './lib/ed2k.js';
import { DEFAULT_AMULE, AmuleError, sendLinks } from './lib/amule.js';

const DEFAULT_SETTINGS = { closeTabs: false, autoThanks: false };
const THANKS_TIMEOUT_MS = 10000;
const PAGE_LOAD_TIMEOUT_MS = 15000;

const state = {
  tabs: [],
  otherTabs: 0,
  excluded: new Set(),
  sent: new Set(),
  thankedThreads: new Set(),
  expanded: new Set(),
  scanning: false,
  sending: false,
  settings: { ...DEFAULT_SETTINGS },
};

let tabRows = [];

const $ = (id) => document.getElementById(id);

/* ---------------- injected into tabs ---------------- */

// These run inside the page, so each must be self-contained: no imports, no closures.

function scanPage(reSource) {
  const found = new Set();
  for (const a of document.querySelectorAll('a[href]')) {
    const href = (a.getAttribute('href') || '').trim();
    if (/^ed2k:\/\//i.test(href)) found.add(href);
  }
  const text = document.body ? document.body.innerText : '';
  for (const match of text.matchAll(new RegExp(reSource, 'g'))) found.add(match[0]);
  return [...found];
}

function findThanksButton() {
  const button = [...document.querySelectorAll('a[href]')].find((a) => (
    URL.canParse(a.href)
    && new URL(a.href).searchParams.has('thanks')
    && [...a.querySelectorAll('img')].some((img) => /^\s*(ringrazia|thank)/i.test(img.alt))
  ));
  if (!button) return null;
  const { origin, pathname, searchParams } = new URL(button.href);
  return { href: button.href, thread: `${origin}${pathname}?t=${searchParams.get('t')}` };
}

function requestPage(href) {
  return fetch(href, { credentials: 'include' }).then((response) => response.ok, () => false);
}

function navigateTo(href) {
  location.assign(href);
}

/* ---------------- storage ---------------- */

async function loadState() {
  const { settings } = await chrome.storage.local.get('settings');
  state.settings = { ...DEFAULT_SETTINGS, ...settings };
  state.settings.amule = { ...DEFAULT_AMULE, ...state.settings.amule };
  const session = await chrome.storage.session.get(['sent', 'thankedThreads']);
  state.sent = new Set(session.sent);
  state.thankedThreads = new Set(session.thankedThreads);
}

function saveSettings() {
  return chrome.storage.local.set({ settings: state.settings });
}

function saveSession() {
  return chrome.storage.session.set({ sent: [...state.sent], thankedThreads: [...state.thankedThreads] });
}

/* ---------------- scanning ---------------- */

async function scan() {
  state.scanning = true;
  setStatus();
  renderList();

  let results = await scanTabs();
  if (state.settings.autoThanks && await revealHiddenLinks(results)) {
    results = await scanTabs();
    setStatus();
  }

  state.tabs = results.filter((tab) => tab.entries.length);
  state.otherTabs = results.length - state.tabs.length;
  state.excluded.clear();
  state.scanning = false;
  renderList();
}

async function scanTabs() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  return Promise.all(tabs.map(scanTab));
}

async function scanTab({ id, title, url = '' }) {
  const tab = { id, title: title || url || 'Untitled tab', host: hostOf(url), entries: [] };
  if (!/^https?:/i.test(url)) return tab;
  try {
    const frames = await executeScan(id);
    const links = frames.flatMap((frame) => frame.result || []);
    tab.entries = uniqueLinks(links.map(parseEd2k).filter(Boolean));
    return tab;
  } catch {
    return tab;
  }
}

// A single blocked iframe can make the all-frames call reject, so retry on the top frame.
async function executeScan(tabId) {
  const args = [ED2K_FILE_RE.source];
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

/* ---------------- thanks ---------------- */

async function runInTab(tabId, func, args = []) {
  const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return frame?.result;
}

// Forums offer one button per post, so a thanked thread would next offer another author's post.
async function claimThanks(tabId) {
  const button = await runInTab(tabId, findThanksButton).catch(() => null);
  if (!button || state.thankedThreads.has(button.thread)) return null;
  state.thankedThreads.add(button.thread);
  return button;
}

async function thankTab(tab) {
  const button = await claimThanks(tab.id);
  if (!button) return false;
  const accepted = await runInTab(tab.id, requestPage, [button.href]).catch(() => false);
  if (!accepted) state.thankedThreads.delete(button.thread);
  return accepted;
}

async function thankTabs(tabs) {
  const outcomes = await Promise.all(tabs.map((tab) => within(THANKS_TIMEOUT_MS, thankTab(tab), false)));
  return tabs.filter((_, index) => outcomes[index]);
}

async function revealHiddenLinks(tabs) {
  const withoutLinks = tabs.filter((tab) => !tab.entries.length);
  const buttons = await Promise.all(withoutLinks.map((tab) => claimThanks(tab.id)));
  const count = buttons.filter(Boolean).length;
  if (!count) return false;

  setStatus({ text: `Thanking ${plural(count, 'thread')} to reveal links…` });
  await saveSession();
  await Promise.all(withoutLinks.map((tab, index) => buttons[index] && openInTab(tab.id, buttons[index].href)));
  return true;
}

function openInTab(tabId, href) {
  const loaded = nextPageLoad(tabId);
  runInTab(tabId, navigateTo, [href]).catch(() => {});
  return loaded;
}

function nextPageLoad(tabId) {
  return new Promise((resolve) => {
    let started = false;
    const finish = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    const onUpdated = (updatedId, { status }) => {
      if (updatedId !== tabId) return;
      if (status === 'loading') started = true;
      if (started && status === 'complete') finish();
    };
    const timer = setTimeout(finish, PAGE_LOAD_TIMEOUT_MS);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

function within(ms, promise, fallback) {
  const timeout = new Promise((resolve) => { setTimeout(resolve, ms, fallback); });
  return Promise.race([promise, timeout]);
}

/* ---------------- selection ---------------- */

function allEntries() {
  return uniqueLinks(state.tabs.flatMap((tab) => tab.entries));
}

function unsentOf(entries) {
  return entries.filter((entry) => !state.sent.has(keyOf(entry)));
}

function selectedOf(entries) {
  return unsentOf(entries).filter((entry) => !state.excluded.has(keyOf(entry)));
}

function setSelected(entries, selected) {
  for (const entry of unsentOf(entries)) {
    if (selected) state.excluded.delete(keyOf(entry));
    else state.excluded.add(keyOf(entry));
  }
  render();
}

/* ---------------- actions ---------------- */

async function copySelected() {
  const links = selectedOf(allEntries()).map((entry) => entry.link);
  try {
    await navigator.clipboard.writeText(links.join('\n'));
    setStatus({ text: `Copied ${plural(links.length, 'link')}` });
  } catch {
    setStatus({ error: "Can't write to the clipboard." });
  }
}

async function sendSelected() {
  if (!state.settings.amule.url) return askForAddress();

  const entries = selectedOf(allEntries());
  state.sending = true;
  setStatus();
  render();
  try {
    const links = entries.map((entry) => entry.link);
    const summary = await sendLinks({ ...state.settings.amule, links, getSessionToken });
    await finishSend(entries, summary);
  } catch (error) {
    if (!(error instanceof AmuleError)) throw error;
    const { message, signIn } = describeError(error);
    setStatus({ error: message, signIn });
  } finally {
    state.sending = false;
    render();
  }
}

async function finishSend(entries, summary) {
  const done = new Set(summary.doneIds);
  const keys = new Set(entries.filter((entry) => done.has(entry.link)).map(keyOf));
  keys.forEach((key) => state.sent.add(key));
  await saveSession();
  setStatus(describeSummary(summary));

  const { autoThanks, closeTabs } = state.settings;
  const tabs = state.tabs.filter((tab) => tab.entries.some((entry) => keys.has(keyOf(entry))));
  const thanked = autoThanks ? await thankTabs(tabs) : [];
  const finished = closeTabs ? tabs.filter((tab) => !unsentOf(tab.entries).length) : [];
  await saveSession();
  await reloadTabs(thanked.filter((tab) => !finished.includes(tab)));
  setStatus(describeSummary(summary, thanked.length));
  await removeTabs(finished);
}

function reloadTabs(tabs) {
  return Promise.allSettled(tabs.map((tab) => chrome.tabs.reload(tab.id)));
}

async function removeTabs(tabs) {
  if (!tabs.length) return;
  try {
    await chrome.tabs.remove(tabs.map((tab) => tab.id));
  } catch {
    return;
  }
  state.tabs = state.tabs.filter((tab) => !tabs.includes(tab));
  renderList();
}

async function getSessionToken(base) {
  try {
    const cookie = await chrome.cookies.get({ url: `${base}/auth/session`, name: 'amuleapi_token' });
    return cookie?.value || null;
  } catch {
    return null;
  }
}

function askForAddress() {
  openSettings();
  setStatus({ text: 'Set your aMule Web address first' });
  $('amule-url').focus();
}

function describeSummary({ added, alreadyShared, failed }, thankedCount = 0) {
  const parts = [];
  if (added) parts.push(`Sent ${added} to aMule`);
  if (alreadyShared) parts.push(`${alreadyShared} already there`);
  if (thankedCount) parts.push(`thanked ${plural(thankedCount, 'thread')}`);
  const error = failed.length ? `${failed.length} refused: ${failed[0].message}` : '';
  return { text: parts.join(' · '), error };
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

function el(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function totalSize(entries) {
  return formatSize(entries.reduce((sum, entry) => sum + entry.size, 0));
}

function renderList() {
  tabRows = state.scanning ? [] : state.tabs.map(createTabRow);
  $('list').replaceChildren(...tabRows.map((row) => row.node), ...listNotes());
  render();
}

function listNotes() {
  const note = listNote();
  return note ? [el('p', { className: 'note', textContent: note })] : [];
}

function listNote() {
  if (state.scanning) return 'Scanning tabs…';
  if (!state.tabs.length) return 'No ed2k links in the open tabs.';
  if (!state.otherTabs) return '';
  return `${plural(state.otherTabs, 'other tab')} ${state.otherTabs === 1 ? 'has' : 'have'} no links`;
}

function createTabRow(tab) {
  const filesId = `files-${tab.id}`;
  const checkbox = el('input', { type: 'checkbox', ariaLabel: `Select all files in ${tab.title}` });
  const meta = el('span', { className: 'tab-meta' });
  const toggle = el('button', { className: 'tab-toggle' }, [
    el('span', { className: 'tab-title', textContent: tab.title, title: tab.title }),
    meta,
    el('span', { className: 'chevron' }),
  ]);
  const fileRows = tab.entries.map(createFileRow);
  const files = el('div', { className: 'files', id: filesId }, fileRows.map((row) => row.node));
  const node = el('div', { className: 'tab' }, [
    el('div', { className: 'tab-row' }, [el('label', { className: 'tab-check' }, [checkbox]), toggle]),
    files,
  ]);

  toggle.setAttribute('aria-controls', filesId);
  toggle.addEventListener('click', () => toggleExpanded(tab.id));
  checkbox.addEventListener('change', () => setSelected(tab.entries, checkbox.checked));

  const update = () => {
    const allSent = !unsentOf(tab.entries).length;
    const expanded = state.expanded.has(tab.id);
    updateGroupCheckbox(checkbox, tab.entries);
    meta.textContent = [tab.host, plural(tab.entries.length, 'file'), allSent ? 'sent' : totalSize(tab.entries)].join(' · ');
    node.classList.toggle('is-sent', allSent);
    toggle.ariaExpanded = String(expanded);
    files.hidden = !expanded;
    fileRows.forEach((row) => row.update());
  };
  return { node, update };
}

function createFileRow(entry) {
  const key = keyOf(entry);
  const checkbox = el('input', { type: 'checkbox' });
  const size = el('span', { className: 'file-size' });
  const node = el('label', { className: 'file' }, [
    checkbox,
    el('span', { className: 'file-name', textContent: entry.name, title: entry.name }),
    size,
  ]);
  checkbox.addEventListener('change', () => setSelected([entry], checkbox.checked));

  const update = () => {
    const sent = state.sent.has(key);
    checkbox.checked = !sent && !state.excluded.has(key);
    checkbox.disabled = sent;
    size.textContent = sent ? 'sent' : formatSize(entry.size);
    node.classList.toggle('is-sent', sent);
  };
  return { node, update };
}

function updateGroupCheckbox(checkbox, entries) {
  const unsent = unsentOf(entries).length;
  const selected = selectedOf(entries).length;
  checkbox.disabled = unsent === 0;
  checkbox.checked = unsent > 0 && selected === unsent;
  checkbox.indeterminate = selected > 0 && selected < unsent;
}

function toggleExpanded(tabId) {
  if (!state.expanded.delete(tabId)) state.expanded.add(tabId);
  render();
}

function render() {
  tabRows.forEach((row) => row.update());
  renderSummary();
  renderActions();
}

function renderSummary() {
  const entries = allEntries();
  $('summary').hidden = state.scanning || !entries.length;
  $('summary-text').textContent = describeSelection(entries);
  updateGroupCheckbox($('select-all'), entries);
}

function describeSelection(entries) {
  const unsent = unsentOf(entries);
  const selected = selectedOf(entries);
  if (!unsent.length) return `${plural(entries.length, 'file')} · sent`;
  if (!selected.length) return `0 of ${plural(unsent.length, 'file')}`;
  const count = selected.length === unsent.length ? '' : `${selected.length} of `;
  return `${count}${plural(unsent.length, 'file')} · ${totalSize(selected)}`;
}

function renderActions() {
  const count = selectedOf(allEntries()).length;
  const unavailable = !count || state.scanning;
  $('send').textContent = state.sending ? 'Sending…' : `Send ${state.scanning ? 0 : count} to aMule`;
  $('send').disabled = unavailable || state.sending;
  $('copy').disabled = unavailable;
  $('rescan').disabled = state.scanning || state.sending;
}

function setStatus({ text, error, signIn } = {}) {
  const lines = [];
  if (text) lines.push(el('p', { textContent: text }));
  if (error) lines.push(el('p', { className: 'error', textContent: error }));
  if (signIn) lines.push(el('p', {}, [createSignInLink()]));
  $('status').replaceChildren(...lines);
}

function createSignInLink() {
  const link = el('button', { className: 'text-button', textContent: 'Open aMule Web' });
  link.addEventListener('click', () => chrome.tabs.create({ url: state.settings.amule.url }));
  return link;
}

/* ---------------- settings ---------------- */

function showSettingsView(visible) {
  $('settings-view').hidden = !visible;
  for (const id of ['links-view', 'footer', 'rescan', 'open-settings']) $(id).hidden = visible;
  setStatus();
}

function openSettings() {
  showSettingsView(true);
  $('close-settings').focus();
}

function closeSettings() {
  showSettingsView(false);
  $('open-settings').focus();
}

function bindSettings() {
  const { settings } = state;
  $('amule-url').value = settings.amule.url;
  $('amule-password').value = settings.amule.password;
  $('close-tabs').checked = settings.closeTabs;
  $('auto-thanks').checked = settings.autoThanks;

  onEdit('amule-url', 'input', (input) => { settings.amule.url = input.value.trim(); });
  onEdit('amule-password', 'input', (input) => { settings.amule.password = input.value; });
  onEdit('close-tabs', 'change', (input) => { settings.closeTabs = input.checked; });
  onEdit('auto-thanks', 'change', (input) => { settings.autoThanks = input.checked; });
}

function onEdit(id, eventName, apply) {
  $(id).addEventListener(eventName, (event) => {
    apply(event.target);
    saveSettings();
  });
}

function bindActions() {
  $('rescan').addEventListener('click', scan);
  $('open-settings').addEventListener('click', openSettings);
  $('close-settings').addEventListener('click', closeSettings);
  $('select-all').addEventListener('change', (event) => setSelected(allEntries(), event.target.checked));
  $('send').addEventListener('click', sendSelected);
  $('copy').addEventListener('click', copySelected);
}

async function main() {
  await loadState();
  bindSettings();
  bindActions();
  await scan();
}

main();
