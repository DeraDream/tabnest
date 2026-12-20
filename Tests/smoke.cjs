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
      update: (id, changes) => {
        if (changes.active) for (const tab of tabs) tab.active = false;
        return Object.assign(api.get(id), changes);
      },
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
    const library = { preferences: { mode: 'panel', edge: 'right', floating: true, hiddenHosts: [], mutedHosts: [],
      duplicateMode: 'prompt', duplicateRule: 'exact', reminderSeconds: 5 }, workspaces: [] };
    const runtime = {
      onMessage: { addListener: fn => { handler = fn; } }, getURL: file => 'https://ext.test/' + file,
      sendNativeMessage: (_, cmd) => {
        if (cmd.action === 'preferences') return library.preferences;
        if (cmd.action === 'configure') {
          const { action, muteHost, unmuteHost, ...patch } = cmd;
          Object.assign(library.preferences, patch);
          if (muteHost) library.preferences.mutedHosts.push(muteHost);
          if (unmuteHost) library.preferences.mutedHosts = library.preferences.mutedHosts.filter(host => host !== unmuteHost);
        }
        if (cmd.action === 'save') {
          if (rejectSave) return { error: '模拟保存失败' };
          library.workspaces.unshift({ name: cmd.name, pages: cmd.pages, id: String(library.workspaces.length + 1), savedAt: Math.floor(Date.now() / 1000) });
        }
        if (cmd.action === 'remind') library.workspaces.find(s => s.id === cmd.id).remindAt = cmd.remindAt;
        if (cmd.action === 'importBackup') {
          for (const space of cmd.backup) if (!library.workspaces.some(s => s.name === space.name)) library.workspaces.push(space);
        }
        return library;
      }
    };
    const context = vm.createContext({ browser: { tabs: api, runtime, action }, crypto: webcrypto, URL, setTimeout, clearTimeout,
      fetch: async url => ({ ok: true, text: async () => fs.readFileSync(path.join(assets, path.basename(url)), 'utf8') }) });
    for (const file of manifest.background.scripts) vm.runInContext(fs.readFileSync(path.join(assets, file), 'utf8'), context);
    await page.exposeFunction('message', message => {
      messages.push(message.type);
      return handler(message, { tab: tabs[0] });
    });
    await page.addInitScript(() => {
      // Simulate a content script: no direct tabs API. Expose shadow trees only to test locators.
      window.browser = { runtime: { getURL: file => 'https://ext.test/' + file, sendMessage: request => {
        if (request.type === 'launch') throw Error('Panel must not wait on launch');
        if (request.type === 'tabs' && window.stallTabs > 0) {
          window.stallTabs--;
          return new Promise(() => {});
        }
        if (request.command?.action === 'load' && window.droppedLoad) {
          window.droppedLoad = false;
          return Promise.reject(new Error('Background suspended'));
        }
        return window.message(request);
      } } };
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
    const pick = (root, name) => root.getByRole('radio', { name, exact: true }).check();
    await entry.waitFor();
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'entry.png') });
    await page.evaluate(() => { window.stallTabs = 1; window.droppedLoad = true; });
    await entry.tap();
    await frame.getByText('正在读取标签页…').waitFor({ timeout: 850 });
    assert.equal(await frame.count(), 1);
    await frame.getByText('Apple Developer', { exact: true }).waitFor();
    await page.waitForTimeout(450);
    assert.equal(messages.filter(type => type === 'tabs').length, 1);
    assert.ok(!messages.includes('launch') && !messages.includes('panelStyle'));
    assert.equal(page.frames().length, 1);
    assert.equal(await page.locator('body').getAttribute('class'), 'original');
    assert.equal(await page.locator('body > main').innerText(), '示例网页');
    assert.equal(await page.evaluate(() => window.siteClicks), 0);
    assert.equal(tabs.length, 6);
    const grip = frame.getByRole('button', { name: '调整面板高度' });
    async function resize(dy) {
      const box = await grip.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + dy, { steps: 12 });
      await page.mouse.up();
      return (await frame.boundingBox()).height;
    }
    const initial = (await frame.boundingBox()).height;
    if (browser.browserType().name() === 'chromium') {
      const cdp = await page.context().newCDPSession(page);
      const box = await grip.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      const touch = (type, dy) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: y + dy }]
      });
      await touch('touchStart', 0);
      for (let dy = 10; dy <= 110; dy += 10) await touch('touchMove', dy);
      assert.ok((await frame.boundingBox()).height < initial - 90);
      for (let dy = 100; dy >= 0; dy -= 10) await touch('touchMove', dy);
      await touch('touchEnd');
      await cdp.detach();
      assert.ok(Math.abs((await frame.boundingBox()).height - initial) < 3);
    }
    assert.ok(Math.abs(await resize(115) - (initial - 115)) < 3);
    assert.ok(Math.abs(await resize(-175) - (initial + 60)) < 3);
    await grip.tap();
    assert.ok((await frame.boundingBox()).height > 800);
    await grip.tap();
    assert.ok((await frame.boundingBox()).height < 540);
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
    assert.ok(await frame.count() === 0);
    await page.evaluate(() => { window.stallTabs = 1; });
    await entry.tap();
    await frame.getByText('正在读取标签页…').waitFor();
    await click(frame, '收起');
    await entry.tap();
    await frame.getByText('Apple Developer', { exact: true }).waitFor();
    assert.equal(await frame.count(), 1);
    assert.ok((await frame.boundingBox()).height < 540);
    await click(frame, '设置');
    await pick(frame, '暗黑');
    assert.equal(await frame.getAttribute('data-theme'), 'dark');
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'theme.png') });
    await click(frame, '取消');
    await page.locator('.panel[data-theme=light]').waitFor();
    await click(frame, '设置');
    await pick(frame, '暗黑');
    await click(frame, '完成');
    await frame.getByText('设置已保存').waitFor();
    assert.equal(library.preferences.theme, 'dark');
    await click(frame, '收起');
    await page.locator('#surface[data-theme=dark] #entry').waitFor();
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'entry-dark.png') });
    await entry.tap();
    await frame.getByText('Apple Developer', { exact: true }).waitFor();
    assert.equal(await frame.getAttribute('data-theme'), 'dark');
    await page.emulateMedia({ colorScheme: 'dark' });
    await click(frame, '设置');
    await pick(frame, '日间');
    await click(frame, '完成');
    await frame.getByText('设置已保存').waitFor();
    assert.equal(await frame.getAttribute('data-theme'), 'light');
    await click(frame, '设置');
    await pick(frame, '跟随系统');
    await click(frame, '完成');
    await page.locator('.panel[data-theme=dark]').waitFor();
    await page.emulateMedia({ colorScheme: 'light' });
    await page.locator('.panel[data-theme=light]').waitFor();
    await click(frame, '收起');
    failQuery = true;
    await entry.tap();
    await frame.getByText('模拟读取失败').waitFor();
    assert.equal(tabs.length, 6);
    failQuery = false;
    await click(frame, '重试');
    await frame.getByText('Apple Developer', { exact: true }).waitFor();
    assert.equal((await frame.locator('article').first().innerText()).split('Apple Developer').length, 2);
    assert.equal(await frame.locator('.search').count(), 1);
    await page.setViewportSize({ width: 320, height: 568 });
    for (const region of ['header', '.toolbar', '.summary-bar']) {
      assert.ok(await frame.locator(region).evaluate(el => el.scrollWidth <= el.clientWidth), region);
    }
    assert.ok((await frame.locator('.list').boundingBox()).height > 100);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'narrow.png') });
    await page.setViewportSize({ width: 393, height: 852 });
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'panel.png') });
    await click(frame, '重复项 1 组');
    assert.equal(await frame.locator('article').count(), 2);
    await frame.getByText('保留', { exact: true }).waitFor();
    await frame.getByText('可关闭', { exact: true }).waitFor();
    await click(frame, '关闭重复项 · 1 页');
    await frame.getByText('关闭 1 个重复标签页？').waitFor();
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'review.png') });
    await click(frame, '取消');
    assert.equal(tabs.length, 6);
    await click(frame, '显示全部');
    await grip.tap();
    if (process.env.SHOTS) {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.locator('.panel[data-theme=dark]').waitFor();
      await page.screenshot({ path: path.join(process.env.SHOTS, 'tall.png') });
      await page.emulateMedia({ colorScheme: 'light' });
    }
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
    await click(frame, '暂存其他标签');
    await frame.getByText('已保存到工作区').waitFor();
    assert.equal(library.workspaces[0].pages.length, 5);
    assert.ok(!library.workspaces[0].pages.some(p => p.url === tabs[0].url));
    await click(frame, '保留原页');
    await click(frame, '暂存全部');
    await click(frame, '保留原页');
    assert.equal(library.workspaces[0].pages.length, 6);
    assert.equal(tabs.length, 6);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'stash.png') });
    await click(frame, '备份');
    await click(frame, '导出备份');
    const backup = await frame.locator('textarea').inputValue();
    assert.equal(JSON.parse(backup).workspaces.length, 3);
    await click(frame, '完成');
    await click(frame, '备份');
    await frame.locator('textarea').fill(backup);
    await click(frame, '导入');
    await frame.getByText('已导入，重复记录已跳过').waitFor();
    await click(frame, '开发');
    await frame.getByText('SwiftUI 教程').waitFor();
    await click(frame, '提醒');
    await click(frame, '保存');
    await frame.getByText('已设置恢复提醒').waitFor();
    assert.ok(library.workspaces.at(-1).remindAt > Date.now() / 1000);
    await click(frame, '改提醒');
    await click(frame, '取消提醒');
    await click(frame, '批量打开');
    assert.equal(await frame.getByRole('checkbox').isChecked(), false);
    await click(frame, '取消');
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
    await click(page, '设置');
    assert.equal(action.popup, 'manager.html');
    await page.getByRole('radio', { name: '独立页面' }).check();
    await page.getByRole('switch', { name: '显示悬浮按钮' }).click();
    assert.ok(await page.getByRole('radio', { name: '左侧' }).isDisabled());
    await page.getByRole('switch', { name: '显示悬浮按钮' }).click();
    await page.getByRole('radio', { name: '左侧' }).check();
    if (process.env.SHOTS) {
      await page.screenshot({ path: path.join(process.env.SHOTS, 'settings.png') });
      await page.locator('summary').tap();
      await page.screenshot({ path: path.join(process.env.SHOTS, 'duplicate-settings.png') });
    }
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
    assert.equal(await page.locator('.grip').count(), 0);
    await page.getByText('关闭重复项 · 2').waitFor();
    await page.locator('input[type=search]').fill('旅行');
    await click(page, '关闭重复项 · 1 页');
    assert.equal(tabs.length, 8);
    await click(page, '关闭 1 页');
    await page.getByText('已关闭 1 页').waitFor();
    assert.equal(tabs.length, 7);
    assert.ok(tabs.some(t => t.id === 1) && !tabs.some(t => t.id === 4));
    assert.ok(tabs.some(t => t.id === 200));
    assert.equal(await page.locator('.summary-bar button').count(), 0);
    await click(page, '设置');
    await page.getByRole('radio', { name: '弹窗' }).check();
    await page.locator('summary').tap();
    const duration = page.getByLabel('提醒停留时间');
    await page.getByRole('radio', { name: '不处理' }).check();
    assert.ok(await duration.isHidden());
    await page.getByRole('radio', { name: '提醒' }).check();
    await duration.selectOption('3');
    await page.getByLabel('匹配规则').selectOption('ignoreTracking');
    await click(page, '完成');
    await page.getByText('设置已保存').waitFor();
    assert.equal(action.popup, 'manager.html');
    assert.equal(library.preferences.reminderSeconds, 3);
    assert.equal(library.preferences.duplicateRule, 'ignoreTracking');

    await page.setViewportSize({ width: 393, height: 852 });
    const card = page.getByRole('region', { name: '页匣重复标签页提醒' });
    const more = page.getByRole('button', { name: '更多重复页操作' });
    const from = { id: 10, url: 'https://site.test/', active: true, incognito: false, windowId: 1 };
    const to = { ...from, id: 11, url: 'https://site.test/?utm_source=test', active: false };
    tabs.splice(0, tabs.length, from, to);
    async function visit(hidden = false) {
      await page.goto(from.url);
      await page.evaluate(hidden => {
        if (hidden) Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        window.siteClicks = 0;
        document.addEventListener('click', () => window.siteClicks++);
      }, hidden);
      for (const file of manifest.content_scripts[0].js) await page.addScriptTag({ path: path.join(assets, file) });
    }
    await visit(true);
    await entry.waitFor();
    assert.ok(await card.isHidden());
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await card.waitFor();
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'duplicate.png') });
    await more.tap();
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'duplicate-more.png') });
    await card.getByText('保留两个标签页').tap();
    assert.ok(await card.isHidden());
    assert.equal(await page.evaluate(() => window.siteClicks), 0);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(120);
    assert.ok(await card.isHidden());
    assert.equal(tabs.length, 2);
    assert.equal(from.active, true);
    library.preferences.floating = false;
    await visit();
    await card.waitFor();
    assert.ok(await entry.isHidden());
    await card.waitFor({ state: 'hidden', timeout: 5000 });
    assert.equal(tabs.length, 2);
    await visit();
    await more.tap();
    await card.getByText('此网站不再提醒').tap();
    await page.getByText('此网站已排除，可在设置中恢复').waitFor();
    assert.deepEqual(library.preferences.mutedHosts, ['site.test']);
    library.preferences.floating = true;
    await visit();
    await entry.waitFor();
    assert.ok(await card.isHidden());
    await entry.tap();
    await frame.getByText('site.test', { exact: true }).first().waitFor();
    await click(frame, '设置');
    await frame.locator('summary').tap();
    await frame.getByLabel('恢复重复页提醒').selectOption('site.test');
    await click(frame, '完成');
    await frame.getByText('设置已保存').waitFor();
    assert.deepEqual(library.preferences.mutedHosts, []);
    await visit();
    await card.waitFor();
    await page.evaluate(() => history.pushState(null, '', '/changed'));
    const sent = messages.length;
    await card.getByText('切换并关闭当前页').tap();
    assert.equal(messages.length, sent);
    assert.ok(from.active && tabs.length === 2);
    from.pinned = true;
    await visit();
    await card.waitFor();
    assert.equal(await card.getByText('切换并关闭当前页').count(), 0);
    await card.getByText('仅切换').tap();
    await page.waitForTimeout(150);
    assert.ok(to.active && tabs.length === 2);
    from.pinned = false;
    api.update(from.id, { active: true });
    library.preferences.duplicateMode = 'switchOnly';
    await visit();
    await entry.waitFor();
    await page.waitForTimeout(200);
    assert.ok(to.active && tabs.length === 2 && await card.isHidden());
    api.update(from.id, { active: true });
    library.preferences.duplicateMode = 'prompt';
    await visit();
    await card.getByText('切换并关闭当前页').tap();
    await page.waitForTimeout(150);
    assert.ok(to.active && tabs.length === 1 && tabs[0] === to);
    await visit();
    await page.evaluate(() => { window.stallTabs = 2; });
    await entry.tap();
    await frame.getByText('连接页匣超时，请重试。').waitFor({ timeout: 6900 });
    assert.equal(tabs.length, 1);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'timeout.png') });
    await click(frame, '重试');
    await frame.getByText('site.test', { exact: true }).first().waitFor();
    await click(frame, '设置');
    await pick(frame, '独立页面');
    await click(frame, '完成');
    await frame.getByText('设置已保存').waitFor();
    await click(frame, '收起');
    await entry.tap();
    await entry.tap();
    await page.waitForTimeout(200);
    assert.equal(tabs.filter(t => t.url.includes('manager.html')).length, 1);
    assert.equal(await frame.count(), 0);
    assert.deepEqual(errors, []);
    console.log(`UI (${browser.browserType().name()}): entry, cold-start retry, theme preview/persistence, sheet resizing, duplicate cleanup, CSP, workspaces, handoff and reminders passed`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
