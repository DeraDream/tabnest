'use strict';
async function tabNestSend(type, data = {}) {
  const request = browser.runtime.sendMessage({ type, ...data });
  // An idle Safari background process can disappear mid-request. Never retry writes.
  const waitLimit = ['entry', 'launch', 'tabs', 'page', 'resume'].includes(type) ||
    ['load', 'preferences'].includes(data.command?.action);
  let timer;
  try {
    const reply = await (waitLimit ? Promise.race([request, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('连接页匣超时，请重试。')), 10000);
    })]) : request);
    if (reply?.disabled) throw new Error('请切换到普通 Safari 窗口。');
    if (!reply || reply.error) throw new Error(reply?.error || '页匣扩展未响应，请重试。');
    return reply;
  } finally { clearTimeout(timer); }
}

// The same renderer runs in a private shadow tree or in an extension-owned document.
// Never bind a panel to the webpage's <main> or change its body or navigation.
function mountTabNest(main, onDismiss) {
const panel = !!onDismiss;
const page = !panel && location.hash.startsWith('#page');
const popup = !panel && !page;
const send = tabNestSend;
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
  node.onclick = event => { if (event.isTrusted) run(action); };
  return node;
}

let library, tabs = [], activeView = 'tabs', workspaceID = null;
let order = 'natural', duplicates = false, selecting = false, selected = new Set();
let busy = false, toastTimer, loaded = false, unavailable = 0;
const current = () => library.workspaces.find(space => space.id === workspaceID);
const list = el('section', 'list');
const tools = el('div', 'tools');
const footer = el('footer');
const search = el('input');
const dialog = el('dialog');
const toast = el('output');
const navigation = el('nav');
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
    const errorField = dialog.open && dialog.querySelector('.error');
    if (errorField) errorField.textContent = error.message;
    else notify(error.message);
  } finally { busy = false; }
}
function dismiss() {
  if (panel) onDismiss();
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
  if (!panel) document.body.className = page ? 'page' : 'popup';
  const header = el('header');
  // Safari supplies the popup title and its own Done button.
  if (popup) header.append(navigation);
  else {
    const mark = el('span', 'mark');
    mark.append(icon('layers'));
    header.append(mark, el('h1', '', '页匣'));
  }
  header.append(button('刷新', refresh, 'refresh', 'icon'), button('打开方式', settings, 'settings', 'icon'));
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
  main.replaceChildren(header, ...(popup ? [] : [navigation]), field, tools, list, footer, dialog, toast);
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
function segments(label, options, value) {
  const group = el('fieldset', 'segments');
  const track = el('div', 'track');
  group.append(el('legend', '', label), track);
  for (const [key, text] of options) {
    const item = el('label');
    const radio = el('input');
    radio.type = 'radio'; radio.name = label; radio.value = key; radio.checked = key === value;
    item.append(radio, el('span', '', text));
    track.append(item);
  }
  return group;
}
function settings() {
  const prefs = library.preferences;
  const mode = segments('默认打开方式', [['panel', '弹窗'], ['page', '独立页面']], prefs.mode);
  const edge = segments('按钮位置', [['left', '左侧'], ['right', '右侧']], prefs.edge);
  const toggle = el('label', 'switch-row', '显示悬浮按钮');
  const floating = el('input');
  floating.type = 'checkbox'; floating.setAttribute('role', 'switch'); floating.checked = prefs.floating;
  toggle.append(floating);
  floating.onchange = () => { edge.disabled = !floating.checked; };
  edge.disabled = !floating.checked;
  const controls = [mode, toggle, edge];
  const restore = choice([['', '恢复已隐藏的网站…'], ...prefs.hiddenHosts.map(host => [host, host])], '', '恢复悬浮按钮');
  if (prefs.hiddenHosts.length) controls.push(restore);
  modal('界面设置', '打开方式下次生效。更改悬浮按钮后可刷新网页。', controls, '完成', async () => {
    const patch = { mode: mode.querySelector(':checked').value, floating: floating.checked,
      edge: edge.querySelector(':checked').value };
    if (restore.value) patch.showHost = restore.value;
    await command('configure', patch);
    dialog.close(); render(); notify('设置已保存');
  });
}
function closeTabs(items, saved = false) {
  modal(saved ? '已保存到工作区' : `关闭 ${items.length} 个标签页？`,
    `${saved ? '是否关闭原来的 ' + items.length + ' 个标签页？' : ''}未提交的表单可能丢失。固定标签和网址已变化的页面会跳过。`,
    [], '关闭标签页', async () => {
      const { skipped } = await send('close', { tabs: items });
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
  await send('activate', { tab });
  dismiss();
}
async function restore(items, active) {
  const { failed } = await send('restore', { urls: items.map(item => item.url), active });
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
    const count = results.length === tabs.length ? `${tabs.length} 项` : `${results.length} / ${tabs.length} 项`;
    const scope = button(count, () => {
      const detail = unavailable ? ` Safari 另有 ${unavailable} 项未返回网址，请检查网站权限。` : '';
      dialog.replaceChildren(el('h2', '', '当前窗口'),
        el('p', '', `可管理 ${tabs.length} 项，当前显示 ${results.length} 项。只统计当前窗口中可读取网址的普通网页，不含无痕页、浏览器内部页面和页匣自身。${detail}`),
        button('知道了', () => dialog.close(), '', 'soft'));
      dialog.showModal();
    }, '', 'count scope');
    scope.setAttribute('aria-label', `当前窗口：${count}，查看统计范围`);
    if (unavailable) scope.append(el('span', 'warning', 'ⓘ'));
    tools.append(scope, filter, sort, button('选择', () => { selecting = true; render(); }));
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
let tabRequest = 0;
async function refresh(tabsOnly = false) {
  const revision = ++tabRequest;
  const [result] = await Promise.all([send('tabs'), tabsOnly ? null : command('load')]);
  if (revision !== tabRequest || !main.isConnected) return;
  // Background updates must not swallow user taps or replace a confirmation dialog.
  if (tabsOnly && (busy || dialog.open || document.hidden)) return;
  const previous = tabs;
  tabs = result.tabs;
  unavailable = result.unavailable;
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
  // The background chooses the presentation before opening the UI. A popup
  // never redirects: iOS can leave the system sheet up even after window.close().
  shell();
  main.inert = true;
  try { await refresh(); } finally { main.inert = false; }
  if (page) await resume();
  loaded = true;
}
function boot() {
  start().catch(error => {
    const actions = el('div', 'actions');
    actions.append(button('重试', boot, 'refresh', 'primary'));
    if (panel) actions.append(button('收起', dismiss, 'close', 'soft'));
    main.replaceChildren(el('p', 'error', error.message), actions);
  });
}
let refreshTimer;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (!loaded || !main.isConnected || document.hidden || dialog.open) return;
    if (busy) return;
    refresh(true).catch(error => notify(error.message));
  }, 180);
}
function onVisible() {
  if (!document.hidden && loaded && !dialog.open) run(refresh);
}
dialog.addEventListener('close', scheduleRefresh);
document.addEventListener('visibilitychange', onVisible);
if (!panel) {
  for (const name of ['onActivated', 'onCreated', 'onRemoved', 'onUpdated', 'onMoved', 'onAttached', 'onDetached']) {
    browser.tabs?.[name]?.addListener(scheduleRefresh);
  }
  window.addEventListener('focus', scheduleRefresh);
  window.addEventListener('pageshow', event => { if (event.persisted) onVisible(); });
}
if (page) {
  window.addEventListener('hashchange', async () => {
    if (!loaded) return;
    try { dialog.close(); await refresh(); await resume(); } catch (error) { notify(error.message); }
  });
}
boot();
return () => {
  clearTimeout(toastTimer);
  clearTimeout(refreshTimer);
  document.removeEventListener('visibilitychange', onVisible);
};
}

if (window === top && location.href.split('#')[0] === browser.runtime.getURL('manager.html')) {
  mountTabNest(document.querySelector('main'));
}
