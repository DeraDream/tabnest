'use strict';
const panel = window !== top || !location.pathname.endsWith('/manager.html');
const page = !panel && location.hash.startsWith('#page');
const popup = !panel && !page;
const $ = selector => document.querySelector(selector);
const main = $('main');
const paths = {
  layers: 'M7 4a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z M3 8v11a2 2 0 0 0 2 2h11 M11 7h7 M11 11h4',
  expand: 'M14 3h7v7 M21 3l-8 8 M10 21H3v-7 M3 21l8-8',
  close: 'M6 6l12 12M18 6L6 18', search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  settings: 'M3 7h5 M12 7h9 M3 17h9 M16 17h5 M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M16 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  check: 'M4 12l5 5L20 6', refresh: 'M21 10a9 9 0 1 0-1 7 M21 4v6h-6',
  folder: 'M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  back: 'M15 5l-7 7 7 7', arrow: 'M9 5l7 7-7 7', sort: 'M3 6h18M3 12h13M3 18h8',
  trash: 'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3M10 10v7M14 10v7',
  external: 'M7 17L18 6M7 6h11v11', plus: 'M4 12h16M12 4v16'
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}
function button(label, action, glyph = '', classes = '') {
  const node = el('button', classes, classes.includes('icon') || classes === 'row' ? '' : label);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  if (glyph) node.prepend(icon(glyph));
  node.onclick = () => run(action);
  return node;
}

let library, tabs = [], activeView = 'tabs', workspaceID = null;
let order = 'natural', duplicates = false, selecting = false, selected = new Set();
let busy = false, toastTimer, loaded = false;
const current = () => library.workspaces.find(space => space.id === workspaceID);
const list = el('section', 'list');
const tools = el('div', 'tools');
const footer = el('footer');
const search = el('input');
const dialog = el('dialog');
const toast = el('output');
const navigation = el('nav');
const send = async (type, data = {}) => {
  const reply = await browser.runtime.sendMessage({ type, ...data });
  if (!reply || reply.error || reply.disabled) throw new Error(reply?.error || '此浏览环境不可用，请切换到普通 Safari 窗口。');
  return reply;
};
async function command(action, fields = {}) {
  library = await send('library', { command: { action, ...fields } });
}
function notify(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
}
async function run(action) {
  if (busy) return;
  busy = true;
  try { await action(); }
  catch (error) {
    if (dialog.open) dialog.querySelector('.error').textContent = error.message;
    else notify(error.message);
  } finally { busy = false; }
}
function dismiss() {
  if (panel) parent.postMessage('tabnest-close', '*');
  else if (popup) window.close();
}
function resetSelection() { selecting = false; selected.clear(); }
function navigate(view, id = null) {
  activeView = view;
  workspaceID = id;
  search.value = '';
  list.scrollTop = 0;
  resetSelection();
  render();
}
async function expand() {
  const view = { activeView, workspaceID, order, duplicates, selecting, query: search.value,
    selected: tabs.filter(t => selected.has(t.id)).map(t => ({ id: t.id, windowId: t.windowId, url: t.url })),
    scroll: list.scrollTop };
  await send('page', { view });
  dismiss();
}
function shell() {
  document.body.className = page ? 'page' : panel ? 'panel' : 'popup';
  const header = el('header');
  const mark = el('span', 'mark');
  mark.append(icon('layers'));
  header.append(mark, el('h1', '', '页匣'), button('刷新', refresh, 'refresh', 'icon'),
    button('打开方式', settings, 'settings', 'icon'));
  if (!page) header.append(button('在独立页面打开', expand, 'expand', 'icon'));
  if (panel) {
    header.append(button('收起', dismiss, 'close', 'icon'));
    let startY;
    header.onpointerdown = event => {
      if (event.target.closest('button')) return;
      startY = event.clientY;
      header.setPointerCapture(event.pointerId);
    };
    header.onpointerup = event => {
      if (event.clientY - startY > 65) dismiss();
      startY = undefined;
    };
    header.onpointercancel = () => { startY = undefined; };
  }
  const field = el('label', 'search');
  search.type = 'search';
  search.autocomplete = 'off';
  search.oninput = () => { render(); list.scrollTop = 0; };
  field.append(icon('search'), search);
  toast.hidden = true;
  toast.setAttribute('role', 'status');
  list.replaceChildren(el('p', '', '正在读取标签页…'));
  main.replaceChildren(header, navigation, field, tools, list, footer, dialog, toast);
}
function modal(title, description, controls, confirm, action, danger = false, cancel = '取消') {
  const actions = el('div', 'actions');
  actions.append(button(cancel, () => dialog.close(), '', 'soft'),
    button(confirm, action, '', danger ? 'danger' : 'primary'));
  dialog.replaceChildren(el('h2', '', title), el('p', '', description), ...controls, el('p', 'error'), actions);
  if (!dialog.open) dialog.showModal();
}
function choice(options, value, label) {
  const select = el('select');
  for (const [key, text] of options) select.add(new Option(text, key));
  select.value = value;
  select.setAttribute('aria-label', label);
  return select;
}
function settings() {
  const prefs = library.preferences;
  const mode = choice([['panel', '弹窗 · 留在当前网页'], ['page', '独立页面 · 复用管理页']], prefs.mode, '默认打开方式');
  const edge = choice([['right', '悬浮按钮 · 右侧'], ['left', '悬浮按钮 · 左侧'], ['off', '隐藏悬浮按钮']], prefs.floating ? prefs.edge : 'off', '悬浮按钮');
  const restore = choice([['', '恢复已隐藏的网站…'], ...prefs.hiddenHosts.map(host => [host, host])], '', '恢复悬浮按钮');
  modal('默认打开方式', '下次从悬浮按钮或 Safari 扩展菜单打开时生效。更改悬浮按钮后请刷新网页。',
    prefs.hiddenHosts.length ? [mode, edge, restore] : [mode, edge], '完成', async () => {
      const patch = { mode: mode.value, floating: edge.value !== 'off' };
      if (patch.floating) patch.edge = edge.value;
      if (restore.value) patch.showHost = restore.value;
      await command('configure', patch);
      dialog.close(); render(); notify('已更新打开方式');
    });
}
function closeTabs(items, saved = false) {
  modal(saved ? '已保存到工作区' : `关闭 ${items.length} 个标签页？`,
    `${saved ? '是否关闭原来的 ' + items.length + ' 个标签页？' : ''}未提交的表单可能丢失。固定标签和网址已变化的页面会跳过。`,
    [], '关闭标签页', async () => {
      const skipped = await TabList.close(browser.tabs, items);
      dialog.close(); resetSelection(); await refresh();
      notify(skipped ? `跳过或未能关闭 ${skipped} 个标签页` : '已关闭标签页');
    }, true, saved ? '保留原页' : '取消');
}
function save(items) {
  const spaces = library.workspaces.map(s => [s.id, s.name]);
  const target = choice([['', '＋ 新建工作区'], ...spaces], '', '保存位置');
  const name = el('input');
  name.placeholder = '工作区名称'; name.maxLength = 40;
  target.onchange = () => { name.hidden = !!target.value; };
  modal(items.length ? `保存 ${items.length} 个标签页` : '新建工作区',
    '仅在本机保存标题与完整网址。相同网址在同一工作区只保留一份。', items.length ? [target, name] : [name],
    '保存', async () => {
      const destination = target.value ? { id: target.value } : { name: name.value };
      await command('save', { ...destination, pages: items.map(t => ({ title: t.title || t.url, url: t.url })) });
      resetSelection(); render();
      if (items.length) closeTabs(items, true);
      else dialog.close();
    });
}
async function activate(tab) {
  if (!TabList.same(tab, await browser.tabs.get(tab.id))) {
    await refresh(); throw new Error('标签页已变化，请重新选择。');
  }
  await browser.tabs.update(tab.id, { active: true });
  dismiss();
}
async function restore(items, active) {
  let failed = 0;
  for (const item of items) {
    if (!TabList.host(item.url)) { failed++; continue; }
    try { await browser.tabs.create({ url: item.url, active }); } catch { failed++; }
  }
  if (active && !failed) return dismiss();
  dialog.close(); await refresh();
  notify(failed ? `${failed} 个网页未能打开` : `已在后台打开 ${items.length} 个网页`);
}
function removePage(space, item) {
  modal('从工作区移除？', `“${item.title}”将从“${space.name}”移除，不会关闭 Safari 标签页。`, [], '移除', async () => {
    await command('remove', { id: space.id, url: item.url });
    dialog.close(); render();
  }, true);
}
function row(title, subtitle, action, symbol, extra = null, checked = null) {
  const block = el('article');
  const link = button(title, action, '', 'row');
  if (checked !== null) {
    const tick = el('span', checked ? 'tick checked' : 'tick');
    if (checked) tick.append(icon('check'));
    link.setAttribute('aria-pressed', String(checked));
    link.append(tick);
  }
  const tile = el('span', 'tile');
  if (symbol === null) tile.append(icon('folder'));
  else {
    const letter = symbol.replace(/^www\./, '').charAt(0).toUpperCase() || '·';
    tile.textContent = letter;
    tile.classList.add(`tone${letter.charCodeAt(0) % 5}`);
  }
  const label = el('span', 'label');
  label.append(el('strong', '', title), el('small', '', subtitle));
  link.setAttribute('aria-description', subtitle);
  link.append(tile, label);
  block.append(link);
  if (extra) block.append(extra);
  list.append(block);
}
function empty(title, detail) {
  const message = el('div', 'empty');
  message.append(icon('layers'), el('strong', '', title), el('p', '', detail));
  list.append(message);
}
function renderTabs() {
  const results = TabList.filter(tabs, search.value, order, duplicates);
  const picked = tabs.filter(t => selected.has(t.id));
  if (selecting) {
    const all = results.length > 0 && results.every(t => selected.has(t.id));
    tools.append(button(all ? '取消全选' : '全选结果', () => {
      for (const item of results) all ? selected.delete(item.id) : selected.add(item.id);
      render();
    }), el('span', 'count', `已选 ${picked.length} 项`), button('取消', () => { resetSelection(); render(); }));
    const store = button('保存到工作区', () => save(picked), 'folder', 'primary');
    const remove = button('关闭…', () => closeTabs(picked), 'trash', 'danger');
    store.disabled = remove.disabled = picked.length === 0;
    footer.append(store, remove);
  } else {
    const sort = choice([['natural', '原始顺序'], ['host', '按域名'], ['title', '按标题']], order, '排序');
    sort.onchange = () => { order = sort.value; render(); };
    const filter = button('重复', () => { duplicates = !duplicates; render(); }, '', duplicates ? 'filter on' : 'filter');
    filter.setAttribute('aria-pressed', String(duplicates));
    tools.append(el('span', 'count', `${results.length} 项`), filter, sort, button('选择', () => { selecting = true; render(); }));
  }
  for (const tab of results) {
    const host = TabList.host(tab.url);
    const action = () => {
      if (!selecting) return activate(tab);
      if (selected.has(tab.id)) selected.delete(tab.id); else selected.add(tab.id);
      render();
    };
    const badge = tab.active ? el('span', 'badge', '当前') : tab.pinned ? el('span', 'badge', '固定') : null;
    row(tab.title || host, host, action, host, badge, selecting ? selected.has(tab.id) : null);
  }
  if (!results.length) empty(tabs.length ? '没有匹配的标签页' : '暂无可管理的标签页',
    tabs.length ? '试试其他关键词或取消重复筛选。' : '仅列出当前窗口可读取的普通网页。请检查 Safari 扩展的网站权限。');
}
function renderSpaces() {
  const space = current();
  if (space) {
    const results = space.pages.filter(item => TabList.matches(item, search.value));
    tools.append(button('工作区', () => navigate('spaces'), 'back'), el('strong', 'space-name', space.name));
    if (results.length) {
      tools.append(button('批量打开', () => modal(`打开 ${results.length} 个网页？`, '将为当前结果新建后台标签页。', [], '打开', () => restore(results, false))));
    } else empty('没有网页', '可从当前标签中选择并保存网页。');
    for (const item of results) {
      row(item.title || item.url, item.url, () => restore([item], true), TabList.host(item.url),
        button('从工作区移除', () => removePage(space, item), 'trash', 'icon muted'));
    }
  } else {
    const results = library.workspaces.filter(s => TabList.matches(s, search.value) || s.pages.some(p => TabList.matches(p, search.value)));
    tools.append(el('span', 'count', `${results.length} 个工作区`), button('新建', () => save([]), 'plus'));
    for (const item of results) {
      row(item.name, `${item.pages.length} 个网页`, () => navigate('spaces', item.id), null, icon('arrow'));
    }
    if (!results.length) empty(search.value ? '未找到工作区' : '还没有工作区', '从“当前标签”中选择网页，保存后可在这里找回。');
  }
}
function render() {
  const y = list.scrollTop;
  const isTabs = activeView === 'tabs';
  search.placeholder = isTabs ? '搜索标题或网址' : current() ? '搜索已保存网页' : '搜索工作区或网页';
  navigation.replaceChildren(button('当前标签', () => navigate('tabs'), '', isTabs ? 'active' : ''),
    button('工作区', () => navigate('spaces'), '', isTabs ? '' : 'active'));
  list.replaceChildren(); tools.replaceChildren(); footer.replaceChildren();
  if (isTabs) renderTabs(); else renderSpaces();
  list.scrollTop = y;
}
async function refresh() {
  const [all] = await Promise.all([browser.tabs.query({ currentWindow: true }), command('load')]);
  const previous = tabs;
  tabs = all.filter(TabList.readable);
  for (const id of selected) {
    const before = previous.find(t => t.id === id);
    if (!before || !tabs.some(t => TabList.same(before, t))) selected.delete(id);
  }
  render();
}
async function resume() {
  const token = location.hash.slice('#page-'.length);
  if (!token) return;
  const { view } = await send('resume', { token });
  if (!view) return;
  ({ activeView, workspaceID, order, duplicates, selecting } = view);
  selected = new Set(view.selected.filter(before => tabs.some(t => TabList.same(before, t))).map(t => t.id));
  search.value = view.query;
  render(); list.scrollTop = view.scroll;
}
async function start() {
  if (globalThis.browser?.extension?.inIncognitoContext) throw new Error('请切换到普通 Safari 窗口。');
  if (panel) {
    if (window === top || !globalThis.browser?.tabs?.query) throw new Error('请从页匣悬浮按钮打开面板。');
    const { allowed } = await send('authorize', { token: location.hash.slice(1) });
    if (!allowed) throw new Error('面板已失效，请重新打开。');
    parent.postMessage('tabnest-ready', '*');
  }
  let pageUnavailable = false;
  if (popup) {
    const prefs = await send('library', { command: { action: 'preferences' } });
    if (prefs.mode === 'page') {
      try { await send('page'); dismiss(); return; }
      catch { pageUnavailable = true; }
    }
  }
  shell();
  main.inert = true;
  try { await refresh(); } finally { main.inert = false; }
  if (pageUnavailable) notify('无法打开独立页面，已切换到弹窗。');
  if (page) await resume();
  loaded = true;
}
function boot() {
  start().catch(error => {
    if (panel && !main.contains(list) && window !== top) { parent.postMessage('tabnest-fallback', '*'); return; }
    main.replaceChildren(el('p', 'error', error.message), button(panel ? '收起' : '重试', panel ? dismiss : boot, panel ? 'close' : 'refresh', 'soft'));
  });
}
document.addEventListener('visibilitychange', () => {
  if (page && loaded && !document.hidden && !dialog.open) run(refresh);
});
window.addEventListener('hashchange', async () => {
  if (!page || !loaded) return;
  try { dialog.close(); await refresh(); await resume(); } catch (error) { notify(error.message); }
});
boot();
