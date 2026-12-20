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
  assert.deepEqual(tabs.filter(items, '旅行', 'natural', false), [items[1]]);
  assert.deepEqual(tabs.filter(items, 'EXAMPLE.org', 'natural', true), [items[0], items[3]]);
  const different = [0, 1].map(n => ({ ...items[n], url: `https://e.org/?id=${n}` }));
  assert.equal(tabs.filter(different, '', 'title', true).length, 0);
  assert.deepEqual(tabs.filter(items, 'swift', 'title', false), [items[0], items[3]]);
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

function background(mode) {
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
        const preferences = { mode, floating: true, hiddenHosts: ['hidden.site'] };
        return command.action === 'preferences' ? preferences : { preferences, workspaces: [] };
      }
    },
    tabs: {
      query: async query => opened.filter(tab => tab.windowId === (query.currentWindow ? 1 : query.windowId)),
      get: async id => opened.find(item => item.id === id),
      create: async opt => { opened.push({ ...opt, id: opened.length }); },
      update: async (id, changes) => Object.assign(opened.find(item => item.id === id), changes),
      remove: async id => opened.splice(opened.findIndex(item => item.id === id), 1)
    }
  };
  const fetch = async url => {
    assert.equal(url, 'safari-web-extension://app/manager.css');
    return { ok: true, text: () => '.panel { height: 100% }' };
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../Extension/Resources/background.js'), 'utf8'),
    { browser, URL, crypto: webcrypto, TabList: tabs, fetch });
  return { send: (message, tab = items[0]) => handle(message, { tab }), opened, calls, action, click, browser };
}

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
