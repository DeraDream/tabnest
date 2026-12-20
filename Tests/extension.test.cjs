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
  let handle;
  const opened = [], calls = [];
  const browser = {
    runtime: {
      getURL: name => 'safari-web-extension://app/' + name,
      onMessage: { addListener: fn => { handle = fn; } },
      sendNativeMessage: async (_, command) => {
        calls.push(command);
        return { mode, floating: true, hiddenHosts: ['hidden.site'] };
      }
    },
    tabs: {
      query: async () => opened,
      create: async opt => { opened.push({ ...opt, id: opened.length }); },
      update: async (id, changes) => Object.assign(opened[id], changes)
    }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../Extension/Resources/background.js'), 'utf8'), { browser, URL, crypto: webcrypto });
  return { send: (message, tab = items[0]) => handle(message, { tab }), opened, calls };
}

test('panel authorization is single-use and scoped to the initiating tab', async () => {
  const { send } = background('panel');
  const { token } = await send({ type: 'launch' });
  assert.ok(token);
  const grant = { type: 'authorize', token };
  assert.equal((await send(grant, items[1])).allowed, false);
  assert.equal((await send(grant)).allowed, true);
  assert.equal((await send(grant)).allowed, false);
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

test('private browsing is rejected before native messaging, and hidden hosts get no button', async () => {
  const { send, calls } = background('panel');
  assert.equal((await send({ type: 'launch' }, { incognito: true })).disabled, true);
  assert.equal(calls.length, 0);
  assert.equal((await send({ type: 'entry', host: 'hidden.site' })).enabled, false);
});
