'use strict';
async function tabNestSend(type, data = {}) {
  // Only retry idempotent reads. A timed-out create/close/restore may already
  // have succeeded in Safari even if its reply never reaches the caller.
  const read = ['entry', 'panelStyle', 'tabs'].includes(type) ||
    (type === 'library' && ['load', 'preferences'].includes(data.command?.action));
  const timed = read || ['page', 'launch', 'resume'].includes(type);
  for (let attempt = 0; ; attempt++) {
    let timer, reply;
    try {
      const payload = { type, ...data };
      // Optional duplicate detection should never prevent the entry from appearing.
      if (attempt && type === 'entry') { payload.checkURL = null; payload.needStyle = false; }
      const request = browser.runtime.sendMessage(payload);
      reply = await (timed ? Promise.race([request, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('连接页匣超时，请重试。')), read ? (attempt ? 3500 : 1600) : 6000);
      })]) : request);
      if (!reply || reply.error) throw new Error(reply?.error || '页匣扩展未响应，请重试。');
    } catch (error) {
      if (!read || attempt) throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
      continue;
    } finally { clearTimeout(timer); }
    if (reply.disabled) throw new Error('请切换到普通 Safari 窗口。');
    return reply;
  }
}

// Set the resolved appearance inside our own shadow tree, never on the website.
function tabNestTheme(root, initial = 'system') {
  const media = matchMedia('(prefers-color-scheme: dark)');
  let preference = initial;
  function apply() {
    root.dataset.theme = preference === 'system' ? (media.matches ? 'dark' : 'light') : preference;
  }
  media.addEventListener('change', apply);
  apply();
  return {
    set(value) { preference = value || 'system'; apply(); },
    destroy() { media.removeEventListener('change', apply); }
  };
}

// The same renderer runs in a private shadow tree or in an extension-owned document.
// Never bind a panel to the webpage's <main> or change its body or navigation.
function mountTabNest(main, onDismiss, bindGrip, initialTheme, onPreferences) {
const panel = !!onDismiss;
const theme = tabNestTheme(panel ? main.parentElement : document.documentElement, initialTheme);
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
let busy = false, toastTimer, reminderTimer, loaded = false, unavailable = 0;
const announced = new Set();
const current = () => library.workspaces.find(space => space.id === workspaceID);
const list = el('section', 'list');
const tools = el('div', 'tools');
const toolbar = el('div', 'toolbar');
const summaryBar = el('div', 'summary-bar');
const counter = el('div', 'counter');
const footer = el('footer');
const search = el('input');
const dialog = el('dialog');
const toast = el('output');
const navigation = el('nav');
async function command(action, fields = {}) {
  library = await send('library', { command: { action, ...fields } });
  if (main.isConnected) {
    theme.set(library.preferences.theme);
    if (action === 'configure') onPreferences?.(library.preferences);
  }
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
  // Only the in-page sheet is resizable. Safari owns the system popup frame.
  const grip = el('button', 'grip');
  if (panel) {
    grip.type = 'button';
    grip.setAttribute('aria-label', '调整面板高度');
    grip.setAttribute('aria-description', '上下拖动调整高度，轻点切换半屏和全屏');
    bindGrip(grip);
  }
  if (!page) header.append(navigation);
  else {
    const mark = el('span', 'mark');
    mark.append(icon('layers'));
    header.append(mark, el('h1', '', '页匣'));
  }
  header.append(button('刷新', refresh, 'refresh', 'icon'), button('设置', settings, 'settings', 'icon'));
  if (!page) header.append(button('在独立页面打开', expand, 'expand', 'icon'));
  if (panel) header.append(button('收起', dismiss, 'close', 'icon collapse'));
  const field = el('div', 'search');
  search.type = 'search';
  search.autocomplete = 'off';
  search.oninput = () => { render(); list.scrollTop = 0; };
  search.setAttribute('aria-label', '搜索');
  field.append(icon('search'), search, counter);
  toolbar.replaceChildren(field, tools);
  toast.hidden = true;
  toast.setAttribute('role', 'status');
  const loading = el('div', 'loading', '正在读取标签页…');
  loading.setAttribute('role', 'status');
  list.replaceChildren(loading);
  main.replaceChildren(...(panel ? [grip] : []), header, ...(page ? [navigation] : []), toolbar, summaryBar, list, footer, dialog, toast);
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
  const appearance = segments('外观', [['system', '跟随系统'], ['light', '日间'], ['dark', '暗黑']], prefs.theme ?? 'system');
  appearance.onchange = () => theme.set(appearance.querySelector(':checked').value);
  dialog.addEventListener('close', () => theme.set(library.preferences.theme), { once: true });
  const controls = [appearance, mode, toggle, edge];
  const restore = choice([['', '恢复已隐藏的网站…'], ...prefs.hiddenHosts.map(host => [host, host])], '', '恢复悬浮按钮');
  if (prefs.hiddenHosts.length) controls.push(restore);
  const details = el('details', 'duplicates');
  const modes = [['prompt', '提醒'], ['switchOnly', '自动切换'], ['off', '不处理']];
  const selectedMode = prefs.duplicateMode ?? 'prompt';
  const behavior = segments('发现重复时', modes, selectedMode);
  const rule = choice([['exact', '完整网址'], ['ignoreFragment', '忽略锚点'], ['ignoreTracking', '忽略常见追踪参数']],
    prefs.duplicateRule ?? 'exact', '匹配规则');
  const seconds = choice([['3', '3 秒'], ['5', '5 秒'], ['10', '10 秒'], ['0', '手动关闭']],
    String(prefs.reminderSeconds ?? 5), '提醒停留时间');
  function field(label, select) {
    const row = el('label', 'option', label);
    row.append(select);
    return row;
  }
  const timer = field('提醒停留时间', seconds);
  const summary = el('summary');
  function describe() {
    const value = behavior.querySelector(':checked').value;
    summary.textContent = '重复标签页 · ' + modes.find(([key]) => key === value)[1];
    timer.hidden = value !== 'prompt';
  }
  behavior.onchange = describe;
  describe();
  details.append(summary, behavior, field('匹配规则', rule), timer,
    el('p', '', '自动切换会保留两个标签页。匹配规则也用于手动筛选，不影响工作区。'));
  const muted = prefs.mutedHosts ?? [];
  const unmute = choice([['', '恢复已排除的网站…'], ...muted.map(host => [host, host])], '', '恢复重复页提醒');
  if (muted.length) details.append(unmute);
  controls.push(details);
  modal('页匣设置', '轻点外观可预览，点完成保存。', controls, '完成', async () => {
    const patch = { mode: mode.querySelector(':checked').value, floating: floating.checked,
      edge: edge.querySelector(':checked').value };
    const selectedTheme = appearance.querySelector(':checked').value;
    if (selectedTheme !== (prefs.theme ?? 'system')) patch.theme = selectedTheme;
    const duplicateMode = behavior.querySelector(':checked').value;
    if (duplicateMode !== selectedMode) patch.duplicateMode = duplicateMode;
    if (rule.value !== prefs.duplicateRule) patch.duplicateRule = rule.value;
    if (Number(seconds.value) !== prefs.reminderSeconds) patch.reminderSeconds = Number(seconds.value);
    if (unmute.value) patch.unmuteHost = unmute.value;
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
function reviewDuplicates(groups, count, rule) {
  const preview = el('div', 'review');
  const rules = { exact: '完整网址', ignoreFragment: '忽略锚点', ignoreTracking: '忽略常见追踪参数' };
  for (const group of groups) {
    if (!group.close.length) continue;
    const section = el('section');
    for (const tab of [...group.keep, ...group.close]) {
      const keep = group.keep.includes(tab);
      const item = el('div', keep ? 'retain' : 'discard');
      const label = el('span', 'label');
      label.append(el('strong', '', tab.title || TabList.host(tab.url)), el('small', '', tab.url));
      item.append(el('span', 'badge', keep ? '保留' : '关闭'), label);
      section.append(item);
    }
    preview.append(section);
  }
  const scope = search.value.trim() ? '仅处理搜索结果。' : '';
  modal(`关闭 ${count} 个重复标签页？`, `${scope}按“${rules[rule]}”匹配。保留当前页和固定页，否则每组保留最靠前的一页。未提交的内容可能丢失。`,
    [preview], `关闭 ${count} 页`, async () => {
      const { closed, skipped } = await send('closeDuplicates', { groups, rule });
      dialog.close();
      duplicates = false;
      await refresh();
      notify(`已关闭 ${closed} 页` + (skipped ? `，跳过 ${skipped} 页` : ''));
    }, true);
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
async function restore(items, active, removeAfterRestore) {
  const request = { urls: items.map(item => item.url), active };
  if (removeAfterRestore) request.removeAfterRestore = removeAfterRestore;
  const { failed, removed } = await send('restore', request);
  if (active && !failed) return dismiss();
  if (removed) { workspaceID = null; search.value = ''; }
  dialog.close(); await refresh();
  if (failed) return notify(`${failed} 个网页未能打开，已保留工作区`);
  const suffix = removed ? '，已移除工作区' : removeAfterRestore ? '，未移除工作区' : '';
  notify(`已在后台打开 ${items.length} 个网页${suffix}`);
}
function restoreAll(space, results) {
  const full = results.length === space.pages.length;
  const label = el('label', 'switch-row', '全部打开成功后移除此工作区');
  const remove = el('input');
  remove.type = 'checkbox';
  label.append(remove);
  modal(`打开 ${results.length} 个网页？`, '将为当前结果新建后台标签页。', full ? [label] : [], '打开',
    () => restore(results, false, full && remove.checked ? space : null));
}
const stamp = seconds => new Date(seconds * 1000).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
async function stash(skipActive) {
  const { tabs: fresh } = await send('tabs');
  const items = fresh.filter(tab => !skipActive || !tab.active);
  if (!items.length || (skipActive && !fresh.some(tab => tab.active))) return notify('没有可暂存的其他标签页');
  const base = '暂存 · ' + stamp(Date.now() / 1000);
  let name = base, n = 1;
  while (library.workspaces.some(space => space.name === name)) name = `${base} (${++n})`;
  await command('save', { name, pages: items.map(t => ({ title: t.title || t.url, url: t.url })) });
  search.value = '';
  render(); list.scrollTop = 0;
  closeTabs(items, true);
}
function setReminder(space) {
  const date = el('input');
  date.type = 'datetime-local';
  date.setAttribute('aria-label', '提醒时间');
  const initial = new Date(Math.max(Date.now() + 3600000, (space.remindAt || 0) * 1000));
  date.value = new Date(initial.getTime() - initial.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  async function update(remindAt) {
    await command('remind', { id: space.id, remindAt });
    dialog.close(); render(); notify(remindAt ? '已设置恢复提醒' : '已取消提醒');
  }
  const controls = [date];
  if (space.remindAt) controls.push(button('取消提醒', () => update(null)));
  modal('提醒恢复工作区', '到时在页匣管理界面提醒。若已关闭，会在下次打开时提示，不发送系统通知。', controls, '保存', () => {
    const time = Date.parse(date.value);
    if (!(time > Date.now())) throw new Error('请选择将来的时间。');
    return update(Math.floor(time / 1000));
  });
}
function scheduleReminders() {
  clearTimeout(reminderTimer);
  const now = Date.now() / 1000;
  const due = library.workspaces.filter(s => s.remindAt && s.remindAt <= now);
  const next = library.workspaces.reduce((t, s) => s.remindAt > now ? Math.min(s.remindAt, t) : t, Infinity);
  if (next !== Infinity) reminderTimer = setTimeout(render, Math.min(2147483647, Math.ceil((next - now) * 1000)));
  if (due.length) {
    navigation.lastElementChild.classList.add('due');
    const fresh = due.filter(s => !announced.has(s.id + ':' + s.remindAt));
    if (fresh.length && !dialog.open && !document.hidden) {
      fresh.forEach(s => announced.add(s.id + ':' + s.remindAt));
      notify(`有 ${due.length} 个工作区到期，可前往恢复`);
    }
  }
}
function backupMenu() {
  const text = el('textarea', 'backup');
  text.setAttribute('aria-label', '工作区备份');
  text.spellcheck = false;
  text.placeholder = '在此粘贴页匣备份 JSON';
  const file = el('input');
  file.type = 'file'; file.accept = 'application/json,.json';
  file.onchange = () => run(async () => {
    const data = file.files[0];
    if (!data) return;
    if (data.size > 5000000) throw new Error('备份文件不能超过 5 MB。');
    text.value = await data.text();
  });
  const exportButton = button('导出备份', () => {
    const data = JSON.stringify({ format: 'TabNest/1', workspaces: library.workspaces });
    text.value = data;
    text.readOnly = true;
    const link = el('a', 'download', '下载 JSON 文件');
    link.download = 'TabNest-workspaces.json';
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    dialog.addEventListener('close', () => URL.revokeObjectURL(link.href), { once: true });
    modal('导出工作区', '备份包含完整网址，请妥善保管。如无法下载，可全选复制下方内容。', [text, ...(panel ? [] : [link])], '全选', () => { text.focus(); text.select(); }, false, '完成');
  });
  exportButton.disabled = !library.workspaces.length;
  modal('工作区备份', '可导出全部工作区，或选择文件、粘贴 JSON 导入。导入不会覆盖现有数据，不恢复提醒。',
    [exportButton, file, text], '导入', async () => {
      let data;
      try { data = JSON.parse(text.value); } catch { throw new Error('请提供有效的 JSON 备份。'); }
      if (data?.format !== 'TabNest/1' || !Array.isArray(data.workspaces) || !data.workspaces.length ||
          new Blob([text.value]).size > 5000000) throw new Error('请选择非空、5 MB 以内的页匣备份。');
      await command('importBackup', { backup: data.workspaces });
      dialog.close(); navigate('spaces'); notify('已导入，重复记录已跳过');
    });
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
  return block;
}
function empty(title, detail) {
  const message = el('div', 'empty');
  message.append(icon('layers'), el('strong', '', title), el('p', '', detail));
  list.append(message);
}
function renderTabs() {
  const rule = library.preferences.duplicateRule;
  const { results, groups, labels, count: removable } = TabList.listing(tabs, search.value, order, duplicates, rule);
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
    const ordering = el('label', order === 'natural' ? 'ordering' : 'ordering sorted');
    ordering.title = sort.selectedOptions[0].textContent;
    ordering.append(icon('sort'), sort);
    if (groups.length || duplicates) {
      const filter = button(duplicates ? '显示全部' : '重复项', () => {
        duplicates = !duplicates;
        render(); list.scrollTop = 0;
      }, duplicates ? 'back' : 'layers', 'filter');
      filter.append(el('span', 'group-count', `${groups.length} 组`));
      filter.setAttribute('aria-pressed', String(duplicates));
      filter.setAttribute('aria-label', duplicates ? '显示全部' : `重复项 ${groups.length} 组`);
      const clean = button(removable ? `关闭重复项 · ${removable} 页` : '无需关闭',
        () => reviewDuplicates(groups, removable, rule), 'trash', 'clean');
      clean.disabled = !removable;
      summaryBar.append(filter, clean);
    }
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
    counter.append(scope);
    tools.append(ordering, button('选择', () => { selecting = true; render(); }, 'check', 'choose'));
  }
  for (const tab of results) {
    const host = TabList.host(tab.url);
    const action = () => {
      if (!selecting) return activate(tab);
      if (selected.has(tab.id)) selected.delete(tab.id); else selected.add(tab.id);
      render();
    };
    const plan = labels.get(tab.id);
    const status = tab.active ? '当前' : tab.pinned ? '固定' : '';
    const text = !selecting && plan ? [status, plan].filter(Boolean).join(' · ') : status;
    const badge = text ? el('span', 'badge', text) : null;
    const path = new URL(tab.url).pathname;
    const block = row(tab.title || host, host + (path === '/' ? '' : path), action, host, badge, selecting ? selected.has(tab.id) : null);
    if (plan && !selecting) block.className = plan === '保留' ? 'retain' : 'discard';
  }
  if (!results.length) empty(tabs.length ? '没有匹配的标签页' : '暂无可管理的标签页',
    tabs.length ? '试试其他关键词或取消重复筛选。' : '仅列出当前窗口可读取的普通网页。请检查 Safari 扩展的网站权限。');
}
function renderSpaces() {
  const space = current();
  if (space) {
    const results = space.pages.filter(item => TabList.matches(item, search.value));
    tools.append(button('工作区', () => navigate('spaces'), 'back'), el('strong', 'space-name', space.name),
      button(space.remindAt ? '改提醒' : '提醒', () => setReminder(space)));
    if (results.length) {
      tools.append(button('批量打开', () => restoreAll(space, results)));
    } else empty('没有网页', '可从当前标签中选择并保存网页。');
    for (const item of results) {
      row(item.title || item.url, item.url, () => restore([item], true), TabList.host(item.url),
        button('从工作区移除', () => removePage(space, item), 'trash', 'icon muted'));
    }
  } else {
    const results = library.workspaces.filter(s => TabList.matches(s, search.value) || s.pages.some(p => TabList.matches(p, search.value)));
    tools.append(el('span', 'count', `${results.length} 个工作区`), button('备份', backupMenu), button('新建', () => save([]), 'plus'));
    if (tabs.length && !search.value.trim()) {
      summaryBar.append(button('暂存全部', () => stash(false), 'folder'));
      if (tabs.length > 1 && tabs.some(t => t.active)) {
        summaryBar.append(button('暂存其他标签', () => stash(true), '', 'clean'));
      }
    }
    for (const item of results) {
      const time = item.remindAt ? `提醒 ${stamp(item.remindAt)}` : item.savedAt ? stamp(item.savedAt) : '';
      const due = item.remindAt && item.remindAt * 1000 <= Date.now();
      row(item.name, `${item.pages.length} 个网页${time ? ' · ' + time : ''}`, () => navigate('spaces', item.id), null,
        due ? el('span', 'badge', '待恢复') : icon('arrow'));
    }
    if (!results.length) empty(search.value ? '未找到工作区' : '还没有工作区', '从“当前标签”中选择网页，保存后可在这里找回。');
  }
}
function render() {
  const y = list.scrollTop;
  const isTabs = activeView === 'tabs';
  search.placeholder = isTabs ? (page ? '搜索标题或网址' : '搜索标签页') : current() ? '搜索已保存网页' : '搜索工作区或网页';
  navigation.replaceChildren(button('当前标签', () => navigate('tabs'), '', isTabs ? 'active' : ''),
    button('工作区', () => navigate('spaces'), '', isTabs ? '' : 'active'));
  toolbar.classList.toggle('stacked', !isTabs || selecting);
  scheduleReminders();
  list.replaceChildren(); tools.replaceChildren(); footer.replaceChildren();
  counter.replaceChildren(); summaryBar.replaceChildren();
  if (isTabs) renderTabs(); else renderSpaces();
  list.scrollTop = y;
}
let tabRequest = 0;
async function refresh(tabsOnly = false) {
  const revision = ++tabRequest;
  const [result, snapshot] = await Promise.all([send('tabs'),
    tabsOnly ? null : send('library', { command: { action: 'load' } })]);
  if (revision !== tabRequest || !main.isConnected) return;
  // Do not replace the target between pointerdown and click on a no-op refresh.
  if (tabsOnly) {
    if (busy || dialog.open || document.hidden) return;
    if (result.unavailable === unavailable && result.tabs.length === tabs.length && result.tabs.every((t, i) => {
      const before = tabs[i];
      return t.id === before.id && t.windowId === before.windowId && t.url === before.url &&
        t.title === before.title && t.active === before.active && t.pinned === before.pinned;
    })) return;
  }
  if (snapshot) {
    library = snapshot;
    theme.set(library.preferences.theme);
  }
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
  // Even during a cold start the sheet must remain draggable and dismissible.
  const controls = main.querySelectorAll('header button:not(.collapse), input');
  for (const node of controls) node.disabled = true;
  await refresh();
  if (!main.isConnected) return;
  if (page) await resume();
  for (const node of controls) node.disabled = false;
  loaded = true;
}
function boot() {
  start().catch(error => {
    if (!main.isConnected) return;
    const actions = el('div', 'actions');
    actions.append(button('重试', boot, 'refresh', 'primary'));
    if (panel) actions.append(button('收起', dismiss, 'close', 'soft'));
    const failure = el('div', 'failure');
    failure.append(icon('layers'), el('h2', '', '暂时无法读取标签页'), el('p', 'error', error.message), actions);
    main.replaceChildren(failure);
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
  theme.destroy();
  clearTimeout(toastTimer);
  clearTimeout(reminderTimer);
  clearTimeout(refreshTimer);
  document.removeEventListener('visibilitychange', onVisible);
};
}

if (window === top && location.href.split('#')[0] === browser.runtime.getURL('manager.html')) {
  mountTabNest(document.querySelector('main'));
}
