const managerURL = browser.runtime.getURL('manager.html');
const pageURL = managerURL + '#page';
const isManager = tab => tab.url?.split('#')[0] === managerURL;
const pending = new Map();
const opening = new Map();
let panelCSS;
let popupMode;

// Safari presents a configured popup *before* the background can handle a tap.
// Remove it in page mode rather than trying to dismiss an already visible sheet.
async function syncMenu(mode) {
  if (!browser.action?.setPopup || popupMode === mode) return;
  try {
    await browser.action.setPopup({ popup: mode === 'page' ? '' : 'manager.html' });
    popupMode = mode;
  } catch { popupMode = undefined; } // onClicked can still use the in-page panel.
}

async function native(command) {
  const result = await browser.runtime.sendNativeMessage('com.deradream.TabNest', command);
  if (!result || result.error) throw new Error(result?.error || '未能连接页匣，请检查扩展是否启用。');
  const prefs = command.action === 'preferences' ? result : result.preferences;
  if (prefs?.mode) await syncMenu(prefs.mode);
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
    const tabs = await windowTabs(source);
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
    const prefs = await native({ action: 'preferences' });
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

async function handle(message, sender) {
  if (sender.tab?.incognito || browser.extension?.inIncognitoContext) return { disabled: true };
  switch (message.type) {
    case 'entry': {
      const prefs = await native({ action: 'preferences' });
      return { enabled: prefs.floating && !prefs.hiddenHosts.includes(message.host), edge: prefs.edge };
    }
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
    case 'library': return native(message.command);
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
    case 'close': return { skipped: await TabList.close(browser.tabs, message.tabs) };
    case 'restore': {
      let failed = 0;
      for (const url of message.urls) {
        if (!TabList.host(url)) { failed++; continue; }
        try { await browser.tabs.create({ ...windowOptions(sender.tab), url, active: message.active === true }); }
        catch { failed++; }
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
