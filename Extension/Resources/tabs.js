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

  function duplicateKey(url, rule) {
    if (rule === 'ignoreFragment') return url.split('#', 1)[0];
    if (rule !== 'ignoreTracking') return url;
    // Do not reserialize the other parameters (order, encoding and repeated keys matter).
    const base = url.split('#', 1)[0];
    const start = base.indexOf('?');
    if (start < 0) return url;
    const parts = base.slice(start + 1).split('&');
    const kept = parts.filter(part => !/^(utm_[a-z0-9_]+|fbclid|gclid|msclkid)(=|$)/i.test(part));
    if (kept.length === parts.length) return url;
    return base.slice(0, start) + (kept.length ? '?' + kept.join('&') : '') + url.slice(base.length);
  }

  function listing(tabs, query, order, duplicates, rule) {
    // Plan in Safari order, before sorting. A search must never target a hidden tab.
    const visible = tabs.filter(tab => matches(tab, query));
    const buckets = new Map();
    for (const tab of visible) {
      const key = `${tab.windowId}:${duplicateKey(tab.url, rule)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(tab);
    }
    const groups = [], labels = new Map();
    let count = 0;
    for (const members of buckets.values()) {
      if (members.length < 2) continue;
      const keep = [], close = [];
      for (const tab of members) (tab.active || tab.pinned ? keep : close).push(tab);
      if (!keep.length) keep.push(close.shift());
      for (const t of keep) labels.set(t.id, '保留');
      for (const t of close) labels.set(t.id, '可关闭');
      groups.push({ keep, close });
      count += close.length;
    }
    const compare = order === 'host' ? (a, b) => host(a.url).localeCompare(host(b.url)) :
      order === 'title' ? (a, b) => (a.title || a.url).localeCompare(b.title || b.url) : null;
    if (compare) {
      if (duplicates) groups.sort((a, b) => compare(a.keep[0], b.keep[0]));
      else visible.sort(compare);
    }
    const results = duplicates ? groups.flatMap(group => [...group.keep, ...group.close]) : visible;
    return { results, groups, labels, count };
  }

  function same(before, now) {
    return !!now && readable(now) && now.id === before.id && now.windowId === before.windowId && now.url === before.url;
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
  async function closeDuplicates(api, groups, rule, windowId) {
    let closed = 0, skipped = 0;
    const retained = new Set(groups.flatMap(group => group.keep.map(t => t.id)));
    for (const { keep, close } of groups) {
      const anchor = keep[0];
      for (const item of close) {
        try {
          // Recheck a retained copy before *each* removal, not just when showing the dialog.
          if (!anchor || retained.has(item.id) || item.active || item.pinned || item.windowId !== windowId ||
              anchor.windowId !== windowId || duplicateKey(anchor.url, rule) !== duplicateKey(item.url, rule)) {
            skipped++; continue;
          }
          const [copy, target] = await Promise.all([api.get(anchor.id), api.get(item.id)]);
          if (!same(anchor, copy) || !same(item, target) || target.active !== false || target.pinned) {
            skipped++; continue;
          }
          await api.remove(item.id);
          closed++;
        } catch { skipped++; }
      }
    }
    return { closed, skipped };
  }
  return { host, readable, matches, listing, same, close, duplicateKey, closeDuplicates };
})();

if (typeof module !== 'undefined') module.exports = TabList;
