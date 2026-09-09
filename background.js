const BADGE_COLOR = '#009788';

async function refreshBadge() {
  const { links = [] } = await chrome.storage.local.get('links');
  await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
  await chrome.action.setBadgeText({ text: links.length ? String(links.length) : '' });
}

chrome.runtime.onInstalled.addListener(refreshBadge);
chrome.runtime.onStartup.addListener(refreshBadge);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.links) refreshBadge();
});
