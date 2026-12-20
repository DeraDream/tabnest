const managerURL = browser.runtime.getURL('manager.html');
const pageURL = managerURL + '#page';
const isManager = tab => tab.url?.split('#')[0] === managerURL;
const pending = new Map();
const opening = new Map();
let panelCSS;
let popupMode;

async function bounded(request, milliseconds) {
  let timer;
  try {
    return await Promise.race([request, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Safari 暂未响应，请重试。')), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

// Safari presents a configured popup *before* the background can handle a tap.
// Remove it in page mode rather than trying to dismiss an already visible sheet.
async function syncMenu(mode) {
  if (!browser.action?.setPopup || popupMode === mode) return;
  try {
    await bounded(browser.action.setPopup({ popup: mode === 'page' ? '' : 'manager.html' }), 1200);
    popupMode = mode;
  } catch { popupMode = undefined; } // onClicked can still use the in-page panel.
}

async function native(command, fromMenu = false) {
  const result = await browser.runtime.sendNativeMessage('com.deradream.TabNest', command);
  if (!result || result.error) throw new Error(result?.error || '未能连接页匣，请检查扩展是否启用。');
  const prefs = command.action === 'preferences' ? result : result.preferences;
  // Safari can stall setPopup while its sheet is being presented. A settings
  // update must not block tab reads or the in-page panel waiting for that API.
  if (prefs?.mode) {
    const updating = syncMenu(prefs.mode);
    if (fromMenu && prefs.mode === 'panel') await updating;
  }
  return result;
}

async function panelStyle() {
  // Read the bundled resource from the extension, not through the host site's CSP.
  if (!panelCSS) {
    const response = await fetch(browser.runtime.getURL('manager.css'));
    if (!response.ok) throw new Error('无法加载面板样式。');
    panelCSS = await response.text();
  }
  return panelCSS;
}

// The focused window can change while the extension is waking. Prefer the sender's
// actual window and use the same scope for reuse, creation, refresh and restore.
function windowOptions(tab) {
  return Number.isInteger(tab?.windowId) && tab.windowId >= 0 ? { windowId: tab.windowId } : {};
}

async function windowTabs(source) {
  const { windowId } = windowOptions(source);
  if (windowId == null) return browser.tabs.query({ currentWindow: true });
  const tabs = await browser.tabs.query({ windowId });
  return tabs.filter(t => t.windowId === windowId);
}

async function openPage(source, view) {
  const key = windowOptions(source).windowId ?? 'current';
  const previous = opening.get(key);
  if (previous && !view) return previous;
  const job = (async () => {
    if (previous) await previous;
    // An abandoned query must not hold the per-window lock forever or create
    // a page long after the user was shown a timeout.
    const tabs = await bounded(windowTabs(source), 3500);
    const existing = tabs.find(tab => !tab.incognito && isManager(tab));
    let url = pageURL;
    if (view) {
      const now = Date.now();
      for (const [token, item] of pending) if (item.until < now) pending.delete(token);
      const token = crypto.getRandomValues(new Uint32Array(4)).join('-');
      pending.set(token, { view, until: now + 15000 });
      url += '-' + token;
    }
    if (existing) {
      if (view || !existing.active) {
        await browser.tabs.update(existing.id, view ? { active: true, url } : { active: true });
      }
    } else {
      await browser.tabs.create({ ...windowOptions(source), url, active: true });
    }
    return { page: true };
  })();
  opening.set(key, job);
  try { return await job; }
  finally { if (opening.get(key) === job) opening.delete(key); }
}

async function menuClick(tab) {
  if (tab?.incognito || browser.extension?.inIncognitoContext) return;
  try {
    const prefs = await bounded(native({ action: 'preferences' }, true), 3000);
    if (prefs.mode === 'page') return await openPage(tab);
  } catch {
    // If the app or tab API failed, show a usable manager with a retry button.
    await syncMenu('panel');
  }
  // Cold start: the menu was clicked before Safari had a popup assigned.
  try {
    if (popupMode === 'panel' && browser.action.openPopup) {
      await browser.action.openPopup();
      return;
    }
  } catch { /* Some Safari hosts don't support opening the system sheet from JS. */ }
  if (tab?.id != null) {
    try { await browser.tabs.sendMessage(tab.id, { type: 'showPanel', css: await panelStyle() }); }
    catch { /* No content script on internal pages. The next tap uses the configured popup. */ }
  }
}

// A background tab can run its first visible check as a result of our switch.
// Do not immediately offer (or automatically switch) back to the tab we left.
const arrivals = new Map();
function canCheck(tab, url, prefs) {
  return tab && TabList.readable(tab) && tab.url === url && windowOptions(tab).windowId != null &&
    prefs.duplicateMode !== 'off' && !prefs.mutedHosts?.includes(TabList.host(url));
}
function matchesDuplicate(source, target, rule) {
  return target && TabList.readable(target) && target.windowId === source.windowId && target.id !== source.id &&
    TabList.duplicateKey(source.url, rule) === TabList.duplicateKey(target.url, rule);
}
async function findDuplicate(source, url, prefs) {
  if (!canCheck(source, url, prefs)) return;
  const now = Date.now();
  for (const [id, item] of arrivals) if (item.until < now) arrivals.delete(id);
  if (arrivals.get(source.id)?.url === url) { arrivals.delete(source.id); return; }
  const tabs = await windowTabs(source);
  if (!tabs.some(t => t.active && TabList.same(source, t))) return;
  const target = tabs.find(t => matchesDuplicate(source, t, prefs.duplicateRule));
  if (target) return { id: target.id, pinned: !!source.pinned, auto: prefs.duplicateMode === 'switchOnly',
    seconds: prefs.reminderSeconds ?? 5 };
}
async function actOnDuplicate(source, { url, id, action }) {
  const changed = new Error('标签页或设置已变化，未执行操作。');
  if (!['switch', 'close', 'auto', 'mute'].includes(action) || !Number.isInteger(id)) throw changed;
  const prefs = await native({ action: 'preferences' });
  if (!canCheck(source, url, prefs) || (action === 'auto') !== (prefs.duplicateMode === 'switchOnly')) throw changed;
  const [current, target] = await Promise.all([browser.tabs.get(source.id), browser.tabs.get(id)]);
  if (!current?.active || !TabList.same(source, current) || !matchesDuplicate(current, target, prefs.duplicateRule)) throw changed;
  if (action === 'mute') {
    await native({ action: 'configure', muteHost: TabList.host(current.url) });
    return { muted: true };
  }
  if (action === 'close' && current.pinned) throw new Error('当前页已固定，不会关闭。');
  arrivals.set(id, { url: target.url, until: Date.now() + 10000 });
  try { await browser.tabs.update(id, { active: true }); }
  catch (error) { arrivals.delete(id); throw error; }
  if (action === 'close') {
    // Never remove a tab if switching failed, either page changed or the user switched back.
    const [from, to] = await Promise.all([browser.tabs.get(current.id), browser.tabs.get(id)]);
    if (!to?.active || !TabList.same(target, to) || from?.active !== false || from.pinned || !TabList.same(current, from)) {
      throw new Error('标签页状态有变，已保留当前页。');
    }
    await browser.tabs.remove(current.id);
  }
  return { switched: true };
}

async function handle(message, sender) {
  if (sender.tab?.incognito || browser.extension?.inIncognitoContext) return { disabled: true };
  switch (message.type) {
    case 'entry': {
      const prefs = await native({ action: 'preferences' });
      const config = { enabled: prefs.floating && !prefs.hiddenHosts.includes(message.host), edge: prefs.edge,
        mode: prefs.mode, theme: prefs.theme ?? 'system' };
      // Warm the stylesheet once per document. A tap can then mount the entire
      // shell without waking Safari's background process or the native handler.
      if (config.enabled && prefs.mode === 'panel' && message.needStyle) {
        try { config.css = await panelStyle(); } catch { /* A tap can request the style again. */ }
      }
      if (message.checkURL) {
        // A denied tabs query must not prevent the floating button from appearing.
        const duplicate = await findDuplicate(sender.tab, message.checkURL, prefs).catch(() => null);
        if (duplicate) config.duplicate = duplicate;
      }
      return config;
    }
    case 'panelStyle': return { css: await panelStyle() };
    case 'duplicate': return actOnDuplicate(sender.tab, message);
    case 'hide':
      await native({ action: 'configure', hideHost: new URL(sender.tab.url).hostname });
      return { enabled: false };
    case 'launch': {
      const prefs = await native({ action: 'preferences' });
      if (prefs.mode === 'page') return openPage(sender.tab);
      return { css: await panelStyle() };
    }
    case 'page': return openPage(sender.tab, message.view);
    case 'resume': {
      const item = pending.get(message.token);
      pending.delete(message.token);
      return { view: item && item.until >= Date.now() ? item.view : null };
    }
    case 'library': {
      const result = await native(message.command);
      // The system popup can change the mode without causing visibilitychange
      // in its underlying page. Refresh that page's cached entry configuration.
      if (message.command.action === 'configure' && !sender.tab) {
        browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
          if (tab && TabList.readable(tab)) return browser.tabs.sendMessage(tab.id, { type: 'refreshEntry' });
        }).catch(() => {});
      }
      return result;
    }
    // Content scripts lack browser.tabs. Expose only the specific operations the UI needs.
    case 'tabs': {
      const all = await windowTabs(sender.tab);
      const tabs = all.filter(t => !isManager(t) && TabList.readable(t)).map(({ id, windowId, title, url, active, pinned, incognito }) =>
        ({ id, windowId, title: title || '', url, active: !!active, pinned: !!pinned, incognito }));
      const unavailable = all.filter(t => t.incognito === false && !t.url).length;
      return { tabs, unavailable };
    }
    case 'activate': {
      const tab = message.tab;
      if (!TabList.same(tab, await browser.tabs.get(tab.id))) throw new Error('标签页已变化，请刷新后重新选择。');
      await browser.tabs.update(tab.id, { active: true });
      return { activated: true };
    }
    case 'closeDuplicates': {
      const prefs = await native({ action: 'preferences' });
      const source = sender.tab ?? (await browser.tabs.query({ active: true, currentWindow: true }))[0];
      const { windowId } = windowOptions(source);
      if (windowId == null || source.incognito !== false || prefs.duplicateRule !== message.rule) {
        throw new Error('窗口或匹配规则已变化，请刷新后重试。');
      }
      return TabList.closeDuplicates(browser.tabs, message.groups, message.rule, windowId);
    }
    case 'close': return { skipped: await TabList.close(browser.tabs, message.tabs) };
    case 'restore': {
      let failed = 0;
      for (const url of message.urls) {
        if (!TabList.host(url)) { failed++; continue; }
        try { await browser.tabs.create({ ...windowOptions(sender.tab), url, active: message.active === true }); }
        catch { failed++; }
      }
      const snapshot = message.removeAfterRestore;
      if (!failed && snapshot && !message.active && message.urls.length &&
          snapshot.pages.length === message.urls.length && snapshot.pages.every((page, i) => page.url === message.urls[i])) {
        try {
          await native({ action: 'finishRestore', snapshot });
          return { failed, removed: true };
        } catch { return { failed, removed: false }; }
      }
      return { failed };
    }
    default: throw new Error('未知请求');
  }
}

browser.action?.onClicked?.addListener(menuClick);
browser.runtime.onMessage.addListener((message, sender) =>
  handle(message, sender).catch(error => ({ error: error.message }))
);
