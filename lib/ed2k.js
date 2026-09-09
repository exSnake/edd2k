// Shared by the popup and the Node tests. The injected page scanner cannot
// import modules, so it receives ED2K_FILE_RE.source as an argument instead.
export const ED2K_FILE_RE = /ed2k:\/\/\|file\|[^|\r\n]+\|\d+\|[0-9A-Fa-f]{32}\|(?:[^|\s]*\|)*\//g;

export function parseEd2k(link) {
  if (typeof link !== 'string') return null;
  const trimmed = link.trim();
  const parts = trimmed.split('|');
  if (parts.length < 5 || !/^ed2k:\/\/$/i.test(parts[0]) || parts[1].toLowerCase() !== 'file') return null;
  const size = Number(parts[3]);
  const hash = parts[4].toUpperCase();
  if (!Number.isInteger(size) || !/^[0-9A-F]{32}$/.test(hash)) return null;
  return { link: trimmed, name: safeDecode(parts[2]), size, hash };
}

export function extractLinks(text) {
  if (typeof text !== 'string') return [];
  return [...new Set(text.match(ED2K_FILE_RE) || [])];
}

// Same file can be linked with different names; hash + size identifies it.
export function keyOf(entry) {
  return `${entry.hash}:${entry.size}`;
}

export function mergeLinks(existing, incoming) {
  const items = [...existing];
  const seen = new Set(existing.map(keyOf));
  const added = [];
  for (const entry of incoming) {
    const key = keyOf(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(entry);
    added.push(entry);
  }
  return { items, added };
}

export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}
