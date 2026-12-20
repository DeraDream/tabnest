// Optional UI smoke test. Default: Chromium. Set BROWSER=webkit to test WebKit.
const { chromium, webkit } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const vm = require('node:vm');
const assets = path.resolve(__dirname, '../Extension/Resources');

(async () => {
  const browser = process.env.BROWSER === 'webkit'
    ? await webkit.launch({ executablePath: process.env.WEBKIT })
    : await chromium.launch({ executablePath: process.env.CHROMIUM });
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
      query: () => { if (failQuery) throw Error('模拟读取失败'); return tabs; }, get: id => tabs.find(t => t.id === id),
      update: (id, changes) => Object.assign(api.get(id), changes),
      create: changes => tabs.push({ ...changes, id: 101, incognito: false }),
      remove: id => tabs.splice(tabs.findIndex(t => t.id === id), 1)
    };
    let handler, menuClick, rejectSave = true, failQuery = false;
    const action = {
      popup: '',
      onClicked: { addListener: fn => { menuClick = fn; } },
      setPopup: async ({ popup }) => { action.popup = popup; },
      openPopup: async () => { throw Error('Unexpected popup'); }
    };
    const messages = [];
    const manifest = require(path.join(assets, 'manifest.json'));
    const library = { preferences: { mode: 'panel', edge: 'right', floating: true, hiddenHosts: [] }, workspaces: [] };
    const runtime = {
      onMessage: { addListener: fn => { handler = fn; } }, getURL: file => 'https://ext.test/' + file,
      sendNativeMessage: (_, cmd) => {
        if (cmd.action === 'preferences') return library.preferences;
        if (cmd.action === 'configure') {
          const { mode, floating, edge } = cmd;
          Object.assign(library.preferences, { mode, floating, edge });
        }
        if (cmd.action === 'save') {
          if (rejectSave) return { error: '模拟保存失败' };
          library.workspaces.push({ name: cmd.name, pages: cmd.pages, id: '1' });
        }
        return library;
      }
    };
    const context = vm.createContext({ browser: { tabs: api, runtime, action }, crypto: webcrypto, URL,
      fetch: async url => ({ ok: true, text: async () => fs.readFileSync(path.join(assets, path.basename(url)), 'utf8') }) });
    for (const file of manifest.background.scripts) vm.runInContext(fs.readFileSync(path.join(assets, file), 'utf8'), context);
    await page.exposeFunction('message', message => {
      messages.push(message.type);
      return handler(message, { tab: tabs[0] });
    });
    await page.addInitScript(() => {
      // Simulate a content script: no direct tabs API. Expose shadow trees only to test locators.
      window.browser = { runtime: { getURL: file => 'https://ext.test/' + file, sendMessage: window.message } };
      const attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (options) { return attach.call(this, { ...options, mode: 'open' }); };
    });
    await page.route('https://ext.test/**', route => route.fulfill({ path: path.join(assets, path.basename(new URL(route.request().url()).pathname)) }));
    await page.route('https://site.test/', route => route.fulfill({ contentType: 'text/html',
      headers: { 'Content-Security-Policy': "frame-src 'none'; style-src 'none'" },
      body: '<meta charset="utf-8"><meta name="viewport" content="width=device-width"><body class="original"><main>示例网页</main></body>' }));
    await page.goto('https://site.test/');
    await page.evaluate(() => {
      window.siteClicks = 0;
      document.addEventListener('click', () => window.siteClicks++);
      document.addEventListener('touchend', () => window.siteClicks++);
    });
    for (const file of manifest.content_scripts[0].js) await page.addScriptTag({ path: path.join(assets, file) });
    const entry = page.getByRole('button', { name: '打开页匣，长按可隐藏' });
    const frame = page.locator('.panel');
    const click = (view, name) => view.getByRole('button', { name, exact: true }).click();
    await entry.tap();
    await frame.getByText('Apple Developer', { exact: true }).waitFor();
    await page.waitForTimeout(450);
    assert.equal(messages.filter(type => type === 'launch').length, 1);
    assert.equal(page.frames().length, 1);
    assert.equal(await page.locator('body').getAttribute('class'), 'original');
    assert.equal(await page.locator('body > main').innerText(), '示例网页');
    assert.equal(await page.evaluate(() => window.siteClicks), 0);
    assert.equal(tabs.length, 6);
    await click(frame, '收起');
    const before = await entry.boundingBox();
    await page.mouse.move(before.x + 20, before.y + 20);
    await page.mouse.down();
    await page.mouse.move(before.x + 20, before.y - 40, { steps: 10 });
    await page.mouse.up();
    assert.ok((await entry.boundingBox()).y < before.y - 40);
    await entry.click({ delay: 720 });
    await page.getByText('在此网站隐藏页匣').waitFor();
    await entry.click();
    assert.equal(messages.filter(type => type === 'launch').length, 1);
    await entry.tap();
    await frame.getByText('Apple Developer', { exact: true }).waitFor();
    await click(frame, '收起');
    failQuery = true;
    await entry.tap();
    await frame.getByText('模拟读取失败').waitFor();
    assert.equal(tabs.length, 6);
    failQuery = false;
    await click(frame, '重试');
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
    assert.equal(await page.evaluate(() => window.siteClicks), 0);
    assert.ok(!messages.includes('page'));
    await click(frame, '在独立页面打开');
    await entry.waitFor();
    await page.goto(tabs.at(-1).url);
    await page.getByText('已选 1 项').waitFor();
    assert.equal(await page.locator('input[type=search]').inputValue(), 'Swift');
    await click(page, '打开方式');
    assert.equal(action.popup, 'manager.html');
    await page.getByRole('radio', { name: '独立页面' }).check();
    await page.getByRole('switch', { name: '显示悬浮按钮' }).click();
    assert.ok(await page.getByRole('radio', { name: '左侧' }).isDisabled());
    await page.getByRole('switch', { name: '显示悬浮按钮' }).click();
    await page.getByRole('radio', { name: '左侧' }).check();
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'settings.png') });
    await click(page, '完成');
    await page.getByText('设置已保存').waitFor();
    assert.equal(library.preferences.mode, 'page');
    assert.equal(library.preferences.edge, 'left');
    assert.equal(action.popup, '');
    const manager = tabs.at(-1);
    manager.active = false;
    await menuClick(tabs[0]);
    assert.ok(manager.active);
    assert.equal(tabs.length, 7);
    // An already presented (stale) system sheet must render locally, never redirect.
    manager.active = false;
    await page.setViewportSize({ width: 370, height: 380 });
    await page.goto('https://ext.test/manager.html');
    await page.getByText('Apple Developer', { exact: true }).waitFor();
    assert.equal(manager.active, false);
    assert.equal(await page.locator('body').getAttribute('class'), 'popup');
    assert.equal(await page.locator('h1, .mark').count(), 0);
    assert.equal(await page.locator('article').count(), 6);
    assert.ok((await page.locator('article').nth(3).boundingBox()).y + 55 <= 380);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'popup.png') });
    await page.locator('input[type=search]').fill('Swift');
    await page.getByText('1 / 6 项').waitFor();
    await page.locator('.scope').click();
    await page.getByText(/可管理 6 项/).waitFor();
    await click(page, '知道了');
    await page.locator('input[type=search]').fill('');
    tabs.push({ ...tabs[0], id: 200, title: '新标签页' });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.getByText('7 项').waitFor();
    await click(page, '打开方式');
    await page.getByRole('radio', { name: '弹窗' }).check();
    await click(page, '完成');
    await page.getByText('设置已保存').waitFor();
    assert.equal(action.popup, 'manager.html');
    assert.deepEqual(errors, []);
    console.log(`UI (${browser.browserType().name()}): tap isolation, drag, hold, CSP, retry, selection, save, workspaces and page handoff passed`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
