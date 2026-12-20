const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { webcrypto } = require('node:crypto');
const tabs = require('../Extension/Resources/tabs.js');
const items = ['Swift', '旅行', 'Safari', 'Swift'].map((title, i) => ({
  title, id: i, windowId: 1, incognito: false, active: i === 0,
  url: `https://example.org/${i === 3 ? 0 : i}`
}));

test('tab scope excludes private, unknown, internal and credential-bearing URLs', () => {
  assert.ok(items.every(tabs.readable));
  for (const change of [{ incognito: true }, { incognito: undefined }, { url: undefined },
    { url: 'safari-web-extension://app/manager.html' }, { url: 'https://user:pw@example.org/' }, { url: 'about:blank' }]) {
    assert.equal(tabs.readable({ ...items[0], ...change }), false);
  }
});

test('search, stable sort and exact URL duplicates', () => {
  assert.deepEqual(tabs.listing(items, '旅行', 'natural', false).results, [items[1]]);
  assert.deepEqual(tabs.listing(items, 'EXAMPLE.org', 'natural', true).results, [items[0], items[3]]);
  const different = [0, 1].map(n => ({ ...items[n], url: `https://e.org/?id=${n}` }));
  assert.equal(tabs.listing(different, '', 'title', true).results.length, 0);
  assert.deepEqual(tabs.listing(items, 'swift', 'title', false).results, [items[0], items[3]]);
});

test('close revalidates target, isolates failures and removes active tab last', async () => {
  const deleted = [];
  const api = {
    async get(id) { return [items[0], { ...items[1], url: 'https://changed.org/' }, { ...items[2], pinned: true }, items[3]][id]; },
    async remove(id) { deleted.push(id); }
  };
  assert.equal(await tabs.close(api, items), 2);
  assert.deepEqual(deleted, [3, 0]);
  assert.equal(tabs.same(items[0], { ...items[0], windowId: 2 }), false);
  assert.equal(await tabs.close({ get: async () => { throw Error('gone'); } }, items), 4);
});

test('duplicate rules drop only the selected parts and leave saved URLs, query order and fragments intact', () => {
  const key = tabs.duplicateKey;
  const url = 'https://t.test/path?utm_source=abc&x=a%20b&fbclid=1&x=b&ref=A&gclid=2#section';
  assert.equal(key(url, 'exact'), url);
  assert.equal(key(url, 'ignoreFragment'), url.split('#')[0]);
  assert.equal(key(url, 'ignoreTracking'), 'https://t.test/path?x=a%20b&x=b&ref=A#section');
  assert.equal(key('https://t.test/?MSCLKID=a#?utm_source=b', 'ignoreTracking'), 'https://t.test/#?utm_source=b');
  const pair = [{ url }, { url: url + '2' }];
  assert.deepEqual(tabs.listing(pair, '', 'natural', true, 'ignoreFragment').results, pair);
  assert.deepEqual(tabs.listing(pair, '', 'natural', true, 'ignoreTracking').results, []);
  assert.equal(pair[0].url, url);
});

function background(mode, settings = {}) {
  let handle, click;
  const opened = [], calls = [];
  const action = {
    popup: '', presentations: 0,
    onClicked: { addListener: fn => { click = fn; } },
    setPopup: async ({ popup }) => { action.popup = popup; },
    openPopup: async () => { action.presentations++; }
  };
  const browser = {
    action,
    runtime: {
      getURL: name => 'safari-web-extension://app/' + name,
      onMessage: { addListener: fn => { handle = fn; } },
      sendNativeMessage: async (_, command) => {
        calls.push(command);
        if (command.mode) mode = command.mode;
        const preferences = { mode, floating: true, hiddenHosts: ['hidden.site'], ...settings };
        return command.action === 'preferences' ? preferences : { preferences, workspaces: [] };
      }
    },
    tabs: {
      query: async query => opened.filter(tab => tab.windowId === (query.currentWindow ? 1 : query.windowId)),
      get: async id => structuredClone(opened.find(item => item.id === id)),
      create: async opt => { opened.push({ ...opt, id: opened.length }); },
      update: async (id, changes) => {
        const tab = opened.find(item => item.id === id);
        if (changes.active) for (const other of opened) if (other.windowId === tab.windowId) other.active = false;
        return Object.assign(tab, changes);
      },
      remove: async id => opened.splice(opened.findIndex(item => item.id === id), 1)
    }
  };
  const fetch = async url => {
    assert.equal(url, 'safari-web-extension://app/manager.css');
    return { ok: true, text: () => '.panel { height: 100% }' };
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../Extension/Resources/background.js'), 'utf8'),
    { browser, URL, crypto: webcrypto, TabList: tabs, fetch, setTimeout, clearTimeout });
  return { send: (message, tab = items[0]) => handle(message, { tab }), opened, calls, action, click, browser };
}

const check = { type: 'entry', host: 'example.org', checkURL: items[0].url };
const act = { type: 'duplicate', id: 3, url: items[0].url, action: 'close' };

test('cleanup groups only visible matches, keeps pinned and active tabs, and ignores sort order', () => {
  const group = ['Z', 'A', 'B'].map((title, id) => ({ ...items[3], title, id }));
  const protectedTabs = [{ ...items[1], id: 4, active: true }, { ...items[1], id: 5, pinned: true }];
  const all = [...group, ...protectedTabs, { ...items[3], id: 6, windowId: 2 }];
  const plan = tabs.listing(all, '', 'title', true, 'exact');
  assert.equal(plan.groups.length, 2);
  assert.equal(plan.results.length, 5);
  assert.equal(plan.count, 2);
  assert.deepEqual(plan.groups[0].keep, [group[0]]);
  assert.deepEqual(plan.groups[1].keep, protectedTabs);
  assert.equal(tabs.listing(all, 'Z', 'title', false).groups.length, 0);
  group[2].active = true;
  assert.deepEqual(tabs.listing(group, '', 'natural', false).groups[0].keep, [group[2]]);
});

test('cleanup checks every retained and removable tab again, even midway through a group', async () => {
  for (const mutation of ['gone', 'private', 'active', 'moved', 'redirect', 'pinned', 'missing', 'none']) {
    const { send, opened, browser } = background('panel', { duplicateRule: 'ignoreFragment' });
    const copy = { ...items[3], id: 4, url: items[3].url + '#tab' };
    opened.push({ ...items[0] }, { ...items[3] }, copy);
    const { groups } = tabs.listing(structuredClone(opened), '', 'natural', false, 'ignoreFragment');
    const remove = browser.tabs.remove;
    browser.tabs.remove = async id => {
      await remove(id);
      if (mutation === 'gone') opened.shift();
      if (mutation === 'private') opened[0].incognito = true;
      if (mutation === 'active') copy.active = true;
      if (mutation === 'moved') copy.windowId = 2;
      if (mutation === 'redirect') opened[0].url += '#changed';
      if (mutation === 'pinned') copy.pinned = true;
      if (mutation === 'missing') opened.pop();
    };
    const result = await send({ type: 'closeDuplicates', groups, rule: 'ignoreFragment' });
    assert.equal(result.closed, mutation === 'none' ? 2 : 1, mutation);
    assert.equal(result.closed + result.skipped, 2);
    if (mutation !== 'none' && mutation !== 'missing') assert.ok(opened.includes(copy));
  }
});

test('cleanup rejects changed preferences, wrong windows and unrelated targets', async () => {
  const { send, opened } = background('panel', { duplicateRule: 'exact' });
  opened.push(...structuredClone(items));
  const { groups } = tabs.listing(opened, '', 'natural', false, 'exact');
  const request = { type: 'closeDuplicates', rule: 'exact', groups };
  assert.ok((await send({ ...request, rule: 'ignoreTracking' })).error);
  assert.equal((await send(request, { ...items[0], windowId: 2 })).skipped, 1);
  groups[0].close = [items[1]];
  assert.equal((await send(request)).skipped, 1);
  assert.equal(opened.length, 4);
});

test('only active readable pages in the same window get a reminder, independent of the floating entry', async () => {
  const prefs = { floating: false };
  const { send, opened, browser } = background('page', prefs);
  opened.push({ ...items[0] }, { ...items[3], windowId: 2 }, { ...items[3], incognito: true },
    { ...items[3], incognito: undefined }, { ...items[3], url: undefined });
  assert.equal((await send(check)).duplicate, undefined);
  opened.push({ ...items[3], url: act.url + '#section' });
  assert.equal((await send(check)).duplicate, undefined);
  prefs.duplicateRule = 'ignoreFragment';
  const reply = await send(check);
  assert.equal(reply.enabled, false);
  assert.equal(reply.duplicate.id, 3);
  assert.equal(reply.duplicate.seconds, 5);
  assert.equal(reply.duplicate.auto, false);
  assert.ok(!JSON.stringify(reply).includes('section'));
  assert.equal((await send({ ...check, checkURL: undefined })).duplicate, undefined);
  assert.equal((await send(check, { ...items[0], windowId: undefined })).duplicate, undefined);
  opened[0].active = false;
  assert.equal((await send(check)).duplicate, undefined);
  opened[0].active = true;
  let queries = 0;
  browser.tabs.query = () => { queries++; throw Error('no access'); };
  prefs.mutedHosts = ['example.org'];
  assert.equal((await send(check)).duplicate, undefined);
  prefs.mutedHosts = [];
  prefs.duplicateMode = 'off';
  assert.equal((await send(check)).duplicate, undefined);
  assert.equal(queries, 0);
  prefs.duplicateMode = 'prompt';
  prefs.floating = true;
  assert.equal((await send(check)).enabled, true);
  assert.equal(queries, 1);
});

test('switch-only and automatic actions retain both pages without switching back on arrival', async () => {
  for (const action of ['switch', 'auto']) {
    const { send, opened } = background('panel', { duplicateMode: action === 'auto' ? 'switchOnly' : 'prompt' });
    opened.push({ ...items[0] }, { ...items[3] });
    assert.equal((await send(check)).duplicate.auto, action === 'auto');
    assert.equal((await send({ ...act, action })).switched, true);
    assert.equal(opened.length, 2);
    assert.equal(opened[1].active, true);
    assert.equal((await send(check, opened[1])).duplicate, undefined);
  }
});

test('explicit switch and close removes only the source; mute stores just its host', async () => {
  const { send, opened, calls } = background('panel');
  opened.push({ ...items[0] }, { ...items[3] });
  assert.equal((await send({ ...act, action: 'mute' })).muted, true);
  assert.equal(calls.at(-1).muteHost, 'example.org');
  assert.equal(opened[0].active, true);
  assert.equal((await send(act)).switched, true);
  assert.deepEqual(opened.map(t => t.id), [3]);
  assert.equal(opened[0].active, true);
});

test('never close stale, pinned, private, inactive or cross-window tabs or close on failed activation', async () => {
  for (const change of ['pinned', 'other', 'private', 'stale', 'off', 'auto', 'failed', 'inactive', 'returned', 'redirect', 'moved', 'gone', 'pinLate']) {
    const prefs = {};
    const { send, opened, browser } = background('panel', prefs);
    const from = { ...items[0] }, to = { ...items[3] };
    opened.push(from, to);
    if (change === 'pinned') from.pinned = true;
    if (change === 'other') to.windowId = 2;
    if (change === 'private') to.incognito = true;
    if (change === 'stale') from.url += '?edited';
    if (change === 'off') prefs.duplicateMode = 'off';
    if (change === 'auto') prefs.duplicateMode = 'switchOnly';
    if (change === 'inactive') from.active = false;
    const update = browser.tabs.update;
    browser.tabs.update = async (...args) => {
      if (change === 'failed') throw Error('no switch');
      if (change === 'returned') return;
      await update(...args);
      if (change === 'pinLate') from.pinned = true;
      if (change === 'redirect') to.url += '?changed';
      if (change === 'moved') from.windowId = 2;
      if (change === 'gone') opened.pop();
    };
    assert.ok((await send(act)).error, change);
    assert.ok(opened.includes(from), change);
  }
});

test('restoring a workspace never drops data on partial, failed or unrequested cleanup', async () => {
  const { send, calls, browser } = background('panel');
  const urls = items.slice(0, 2).map(t => t.url);
  const snapshot = { pages: urls.map(url => ({ url })) };
  const request = { type: 'restore', urls, active: false, removeAfterRestore: snapshot };
  await send({ ...request, removeAfterRestore: undefined });
  await send({ ...request, urls: urls.slice(1) });
  assert.equal(calls.length, 0);
  assert.equal((await send(request)).removed, true);
  assert.equal(calls.pop().action, 'finishRestore');
  browser.tabs.create = async options => { if (options.url === urls[1]) throw Error('failed'); };
  assert.equal((await send(request)).failed, 1);
  assert.equal(calls.length, 0);
});

test('panel entry preloads styles once without waiting for Safari menu synchronization', async () => {
  const { send, browser, opened, calls } = background('panel', { theme: 'dark' });
  browser.action.setPopup = () => new Promise(() => {});
  const config = await send({ type: 'entry', host: 'example.org', needStyle: true });
  assert.equal(config.theme, 'dark');
  assert.equal(config.mode, 'panel');
  assert.match(config.css, /\.panel/);
  assert.equal((await send({ type: 'entry', host: 'example.org', needStyle: false })).css, undefined);
  assert.equal((await send({ type: 'entry', host: 'hidden.site', needStyle: true })).css, undefined);
  assert.equal((await send({ type: 'panelStyle' })).css, config.css);
  assert.equal(calls.length, 3);
  assert.equal(opened.length, 0);
});

test('a stalled page query releases the window lock and cannot open a late second manager', async () => {
  const { send, browser, opened } = background('page');
  const query = browser.tabs.query;
  let resume;
  browser.tabs.query = () => new Promise(resolve => { resume = resolve; });
  assert.match((await send({ type: 'page' })).error, /未响应/);
  browser.tabs.query = query;
  assert.equal((await send({ type: 'page' })).page, true);
  resume([]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(opened.length, 1);
});

test('panel launch needs no iframe, token or new tab', async () => {
  const { send, opened } = background('panel');
  const reply = await send({ type: 'launch' });
  assert.match(reply.css, /\.panel/);
  assert.equal(opened.length, 0);
});

test('panel operations run in the background, filter private tabs and revalidate before acting', async () => {
  const { send, opened } = background('panel');
  opened.push(...items.map(t => ({ ...t })), { ...items[0], id: 5, incognito: true });
  const result = await send({ type: 'tabs' });
  assert.equal(result.tabs.length, 4);
  assert.equal((await send({ type: 'activate', tab: result.tabs[1] })).activated, true);
  assert.equal(opened[1].active, true);
  opened[2].url = 'https://changed.example/';
  assert.ok((await send({ type: 'activate', tab: result.tabs[2] })).error);
  assert.equal((await send({ type: 'close', tabs: result.tabs.slice(2) })).skipped, 1);
  assert.ok(opened.some(t => t.id === 2));
  assert.ok(!opened.some(t => t.id === 3));
  assert.equal((await send({ type: 'restore', urls: ['javascript:alert(1)', items[1].url], active: true })).failed, 1);
  assert.equal(opened.at(-1).url, items[1].url);
});

test('default page mode reuses a manager tab and transfers selection without exposing URLs in the hash', async () => {
  const { send, opened } = background('page');
  assert.equal((await send({ type: 'launch' })).page, true);
  await send({ type: 'launch' });
  const view = { selected: [items[0]], query: 'private search' };
  await send({ type: 'page', view });
  assert.equal(opened.length, 1);
  assert.equal(opened[0].url.includes('example.org'), false);
  const token = opened[0].url.split('#page-')[1];
  assert.deepEqual((await send({ type: 'resume', token })).view, view);
  assert.equal((await send({ type: 'resume', token })).view, null);
});

test('menu bypasses the popup in page mode, even on cold start and overlapping taps', async () => {
  const manifest = require('../Extension/Resources/manifest.json');
  assert.equal(manifest.action.default_popup, undefined);
  const { click, action, opened, send } = background('page');
  await Promise.all([click(items[0]), send({ type: 'launch' }), click(items[0])]);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].windowId, 1);
  assert.equal(action.popup, '');
  assert.equal(action.presentations, 0);
  await send({ type: 'library', command: { action: 'configure', mode: 'panel' } });
  assert.equal(action.popup, 'manager.html');
  await send({ type: 'library', command: { action: 'configure', mode: 'page' } });
  assert.equal(action.popup, '');
  await click({ ...items[0], windowId: 2 });
  assert.equal(opened.length, 2);
  assert.equal(opened[1].windowId, 2);
  assert.equal(action.presentations, 0);
});

test('cold menu opens one panel; hosts without openPopup use the content script', async () => {
  const { click, action, opened, browser } = background('panel');
  await click(items[0]);
  assert.equal(action.popup, 'manager.html');
  assert.equal(action.presentations, 1);
  assert.equal(opened.length, 0);
  action.openPopup = undefined;
  let fallback;
  browser.tabs.sendMessage = async (id, message) => { fallback = [id, message.type]; };
  await click(items[1]);
  assert.deepEqual(fallback, [items[1].id, 'showPanel']);
  assert.equal(opened.length, 0);
});

test('same window returns 42 readable tabs to page and popup, not the other window’s 3', async () => {
  const { opened, send, click } = background('page');
  for (let id = 0; id < 45; id++) opened.push({ ...items[0], id, windowId: id < 42 ? 1 : 2 });
  opened.push({ ...items[0], id: 46, url: undefined }, { ...items[1], id: 47, incognito: true });
  const popup = await send({ type: 'tabs' }, null);
  await click(items[1]);
  const page = await send({ type: 'tabs' }, opened.at(-1));
  assert.equal(page.tabs.length, 42);
  assert.equal(page.unavailable, 1);
  assert.deepEqual(page, popup);
  assert.equal((await send({ type: 'tabs' }, { windowId: 2 })).tabs.length, 3);
});

test('private browsing is rejected before native messaging, and hidden hosts get no button', async () => {
  const { send, calls } = background('panel');
  assert.equal((await send({ type: 'launch' }, { incognito: true })).disabled, true);
  assert.equal(calls.length, 0);
  assert.equal((await send({ type: 'entry', host: 'hidden.site' })).enabled, false);
});
