// Optional UI smoke test: install playwright and its Chromium runtime first.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const vm = require('node:vm');
const assets = path.resolve(__dirname, '../Extension/Resources');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  try {
    const page = await browser.newPage({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const tabs = [
      ['Apple Developer', 'https://developer.apple.com/'], ['日本旅行 · 行程计划', 'https://travel.example.com/'],
      ['SwiftUI 教程', 'https://developer.apple.com/tutorials/swiftui'], ['UI 设计参考', 'https://www.figma.com/'],
      ['日本旅行 · 行程计划', 'https://travel.example.com/'], ['阅读清单', 'https://reader.example.com/']
    ].map(([title, url], id) => ({ title, url, id, windowId: 1, active: id === 0, incognito: false }));
    const api = {
      query: () => tabs, get: id => tabs.find(t => t.id === id),
      update: (id, changes) => Object.assign(api.get(id), changes),
      create: changes => tabs.push({ ...changes, id: 101, incognito: false }),
      remove: id => tabs.splice(tabs.findIndex(t => t.id === id), 1)
    };
    let handler, rejectSave = true;
    const library = { preferences: { mode: 'panel', edge: 'right', floating: true, hiddenHosts: [] }, workspaces: [] };
    const runtime = {
      onMessage: { addListener: fn => { handler = fn; } }, getURL: file => 'https://ext.test/' + file,
      sendNativeMessage: (_, cmd) => {
        if (cmd.action === 'preferences') return library.preferences;
        if (cmd.action === 'configure') library.preferences.mode = cmd.mode;
        if (cmd.action === 'save') {
          if (rejectSave) return { error: '模拟保存失败' };
          library.workspaces.push({ name: cmd.name, pages: cmd.pages, id: '1' });
        }
        return library;
      }
    };
    vm.runInNewContext(fs.readFileSync(path.join(assets, 'background.js'), 'utf8'), { browser: { tabs: api, runtime }, crypto: webcrypto, URL });
    await page.exposeFunction('message', message => handler(message, { tab: tabs[0] }));
    await page.exposeFunction('tabAction', (name, ...args) => api[name](...args));
    await page.addInitScript(() => {
      window.browser = { runtime: { getURL: file => 'https://ext.test/' + file, sendMessage: window.message },
        tabs: new Proxy({}, { get: (_, key) => (...args) => window.tabAction(key, ...args) }) };
    });
    await page.route('https://ext.test/**', route => route.fulfill({ path: path.join(assets, path.basename(new URL(route.request().url()).pathname)) }));
    await page.route('https://site.test/', route => route.fulfill({ contentType: 'text/html', body: '<meta charset="utf-8"><meta name="viewport" content="width=device-width"><body>示例网页</body>' }));
    await page.goto('https://site.test/');
    await page.addScriptTag({ path: path.join(assets, 'content.js') });
    await page.waitForFunction(() => document.documentElement.lastElementChild.tagName === 'DIV');
    const ready = page.waitForEvent('framenavigated', { predicate: f => f.url().includes('panel.html') });
    await page.touchscreen.tap(360, 565);
    const frame = await ready;
    const click = (view, name) => view.getByRole('button', { name, exact: true }).click();
    await frame.getByText('Apple Developer', { exact: true }).waitFor();
    assert.equal((await frame.locator('article').first().innerText()).split('Apple Developer').length, 2);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'panel.png') });
    await click(frame, '重复');
    assert.equal(await frame.locator('article').count(), 2);
    await click(frame, '重复');
    await click(frame, '选择');
    await click(frame, 'SwiftUI 教程');
    await click(frame, '保存到工作区');
    await frame.getByPlaceholder('工作区名称').fill('开发');
    await click(frame, '保存');
    await frame.getByText('模拟保存失败').waitFor();
    assert.equal(tabs.length, 6);
    rejectSave = false;
    await click(frame, '保存');
    await click(frame, '保留原页');
    assert.equal(tabs.length, 6);
    await click(frame, '工作区');
    await click(frame, '开发');
    await frame.getByText('SwiftUI 教程').waitFor();
    await click(frame, '当前标签');
    await frame.locator('input[type=search]').fill('Swift');
    await click(frame, '选择');
    await click(frame, 'SwiftUI 教程');
    await click(frame, '在独立页面打开');
    await page.goto(tabs.at(-1).url);
    await page.getByText('已选 1 项').waitFor();
    assert.equal(await page.locator('input[type=search]').inputValue(), 'Swift');
    await click(page, '打开方式');
    await page.getByRole('combobox', { name: '默认打开方式' }).selectOption('page');
    await click(page, '完成');
    await page.getByText('已更新打开方式').waitFor();
    assert.equal(library.preferences.mode, 'page');
    const manager = tabs.at(-1);
    manager.active = false;
    await page.goto('https://ext.test/manager.html');
    await page.waitForFunction(() => document.readyState === 'complete');
    for (let retry = 0; !manager.active && retry < 20; retry++) await page.waitForTimeout(50);
    assert.ok(manager.active);
    assert.equal(tabs.length, 7);
    library.preferences.mode = 'panel';
    await page.reload();
    await page.getByText('Apple Developer', { exact: true }).waitFor();
    assert.equal(await page.locator('body').getAttribute('class'), 'popup');
    assert.deepEqual(errors, []);
    console.log('UI: panel, search, selection, failure, save, workspace, page handoff and settings passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
