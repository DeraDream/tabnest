// Safari may stop this script when idle. Only short-lived UI handoffs live here.
const pageURL = browser.runtime.getURL('manager.html') + '#page';
const pending = new Map();

function issue(kind, tabId, value) {
  const now = Date.now();
  for (const [key, item] of pending) if (item.until < now) pending.delete(key);
  const key = crypto.randomUUID();
  pending.set(key, { kind, tabId, value, until: now + 15000 });
  return key;
}

function consume(key, kind, tabId) {
  const item = pending.get(key);
  if (!item || item.kind !== kind || item.until < Date.now() ||
      (item.tabId != null && item.tabId !== tabId)) return null;
  pending.delete(key);
  return item.value;
}

async function native(command) {
  // Safari routes this to the native handler bundled with the extension.
  const result = await browser.runtime.sendNativeMessage('com.deradream.TabNest', command);
  if (!result || result.error) throw new Error(result?.error || '未能连接页匣，请检查扩展是否启用。');
  return result;
}

async function openPage(view) {
  const tabs = await browser.tabs.query({ currentWindow: true });
  const existing = tabs.find(tab => !tab.incognito && tab.url?.split('#')[0] === pageURL.split('#')[0]);
  let url = pageURL;
  if (view) url += '-' + issue('view', null, view);
  if (existing) {
    const changes = { active: true };
    if (view) changes.url = url;
    await browser.tabs.update(existing.id, changes);
  } else {
    await browser.tabs.create({ url, active: true });
  }
  return { page: true };
}

async function handle(message, sender) {
  const id = sender.tab?.id;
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
      if (prefs.mode === 'page') return openPage();
      return { token: issue('panel', id, true) };
    }
    case 'authorize':
      return { allowed: consume(message.token, 'panel', id) === true };
    case 'page': return openPage(message.view);
    case 'resume': return { view: consume(message.token, 'view', null) };
    case 'library': return native(message.command);
    default: throw new Error('未知请求');
  }
}

browser.runtime.onMessage.addListener((message, sender) =>
  handle(message, sender).catch(error => ({ error: error.message }))
);
