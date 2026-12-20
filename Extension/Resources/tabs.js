// This file is also exercised by the Node tests without a browser.
const TabList = (() => {
  function host(url) {
    try {
      const parsed = new URL(url);
      if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password) {
        return parsed.hostname;
      }
    } catch { /* Safari may omit a URL when access is denied. */ }
    return '';
  }

  function readable(tab) {
    return tab.incognito === false && Number.isInteger(tab.id) && !!host(tab.url);
  }

  function matches(item, query) {
    const needle = query.trim().toLowerCase();
    return [item.title, item.url, item.name].some(value => value?.toLowerCase().includes(needle));
  }

  function filter(tabs, query, order, duplicates) {
    const counts = new Map();
    for (const tab of tabs) counts.set(tab.url, (counts.get(tab.url) || 0) + 1);
    const results = tabs.filter(tab => matches(tab, query) && (!duplicates || counts.get(tab.url) > 1));
    if (order === 'host') results.sort((a, b) => host(a.url).localeCompare(host(b.url)));
    if (order === 'title') results.sort((a, b) => (a.title || a.url).localeCompare(b.title || b.url));
    return results;
  }

  function same(before, now) {
    return readable(now) && now.id === before.id && now.windowId === before.windowId && now.url === before.url;
  }

  async function close(api, selected) {
    // Leave the tab holding the panel until last, otherwise the JS context disappears.
    const ordered = [...selected].sort((a, b) => Number(!!a.active) - Number(!!b.active));
    let skipped = 0;
    for (const item of ordered) {
      try {
        const current = await api.get(item.id);
        if (!same(item, current) || current.pinned) { skipped++; continue; }
        await api.remove(item.id);
      } catch { skipped++; }
    }
    return skipped;
  }
  return { host, readable, matches, filter, same, close };
})();

if (typeof module !== 'undefined') module.exports = TabList;
