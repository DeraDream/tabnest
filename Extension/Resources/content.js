(() => {
  if (window !== top || browser.extension?.inIncognitoContext || !(document.body instanceof HTMLBodyElement)) return;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483646!important;pointer-events:none!important';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = new CSSStyleSheet();
  style.replaceSync(`
    * { box-sizing:border-box; font:15px -apple-system,system-ui,sans-serif }
    button { position:absolute; pointer-events:auto; border:none; cursor:pointer }
    #surface { display:contents; color-scheme:light; --ink:#172f50; --paper:#f9fcff; --tint:#e5f1ff; --accent:#235faa;
      --ring:#fff; --orb:linear-gradient(145deg,#e6f6ff,#9accff); --front:#fff; --edge:#bedbfb }
    #surface[data-theme=dark] { color-scheme:dark; --ink:#eaf4ff; --paper:#152337; --tint:#233b57; --accent:#a3d4ff;
      --ring:#86bcf581; --orb:linear-gradient(145deg,#35577f,#142744); --front:#264464; --edge:#365579 }
    #entry { width:46px; height:46px; top:64%; border-radius:50%; color:var(--accent); background:var(--orb);
      padding:0; border:1px solid var(--ring); box-shadow:0 4px 14px #113f7840,0 1px 3px #112d5029;
      touch-action:none; -webkit-user-select:none; -webkit-touch-callout:none; -webkit-tap-highlight-color:transparent }
    #entry:active { transform:scale(.95) }
    #entry svg { width:29px; height:29px; display:block; margin:auto; pointer-events:none }
    #entry[aria-busy=true]::after { content:''; position:absolute; inset:-2px; border:2px solid transparent;
      border-top-color:var(--accent); border-radius:50%; animation:turn .9s linear infinite }
    @keyframes turn { to { transform:rotate(1turn) } }
    @media (prefers-reduced-motion:reduce) { #entry[aria-busy=true]::after { animation:none } }
    #hide { border-radius:15px; white-space:nowrap; padding:13px; background:var(--paper); color:var(--ink);
      box-shadow:0 5px 16px #103c702e; border:1px solid var(--edge) }
    #shade { position:absolute; inset:0; background:#0d203e63; pointer-events:auto; touch-action:none }
    #sheet { position:absolute; bottom:0; left:50%; transform:translateX(-50%); width:min(100%,600px);
      height:70%; min-height:min(320px,94%); max-height:calc(100% - max(12px,env(safe-area-inset-top)));
      border-radius:26px 26px 0 0; box-shadow:0 -8px 32px #0b213324; overflow:hidden; pointer-events:auto }
    #repeat { position:absolute; inset:auto 0 max(14px,env(safe-area-inset-bottom)); margin:auto;
      width:min(420px,calc(100% - 24px)); max-height:90%; overflow:auto; overscroll-behavior:contain;
      padding:14px; color:var(--ink); background:var(--paper); border:1px solid var(--edge); border-radius:20px;
      box-shadow:0 6px 24px #0a203940; pointer-events:auto; direction:ltr; text-align:left }
    #repeat strong { display:block; color:var(--accent); font-size:13px; font-weight:600; margin-bottom:4px }
    #repeat div { padding:0 34px 13px 2px; font-size:16px; font-weight:550 }
    #repeat section { display:flex; gap:6px }
    #repeat button { position:static; color:inherit; background:var(--tint); min-height:44px; width:100%;
      padding:6px; border-radius:12px; font-weight:550; touch-action:manipulation }
    #repeat button:active { opacity:.75 }
    #repeat #dismiss { position:absolute; right:5px; top:6px; width:44px; color:var(--accent); background:none; font-size:24px }
    #repeat #more { width:48px; flex:none; letter-spacing:1px }
    #repeat #primary { background:#add7ff; color:#123c6d }
    #repeat aside button { margin-top:6px }
    #entry:has(~ #repeat #more[aria-expanded="true"]) { visibility:hidden }
    output { position:absolute; bottom:14%; left:50%; transform:translateX(-50%); width:max-content;
      max-width:90%; text-align:center; color:var(--ink); background:var(--paper); border:1px solid var(--edge);
      box-shadow:0 4px 20px #0b25452b; padding:10px 16px; border-radius:16px; overflow-wrap:anywhere }
  `);
  shadow.adoptedStyleSheets = [style];
  const surface = document.createElement('div');
  surface.id = 'surface';
  shadow.append(surface);
  const theme = tabNestTheme(surface);
  const entry = document.createElement('button');
  entry.id = 'entry';
  entry.setAttribute('aria-label', '打开页匣，长按可隐藏');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  for (const [d, fill] of [
    ['M6 10V9a4 4 0 0 1 4-4h12a4 4 0 0 1 4 4v1', 'none'],
    ['M4 15a4 4 0 0 1 4-4h16a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z', 'var(--front)'],
    ['M12 16h8', 'none']
  ]) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', fill);
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2.2');
    path.setAttribute('stroke-linecap', 'round');
    svg.append(path);
  }
  entry.append(svg);
  const hide = document.createElement('button');
  hide.id = 'hide';
  entry.type = hide.type = 'button';
  hide.textContent = '在此网站隐藏页匣';
  hide.hidden = true;
  const output = document.createElement('output');
  output.hidden = true;
  surface.append(entry, hide, output);

  // Do not let a site's delegated click/touch handlers navigate when the user taps our UI.
  for (const type of ['click', 'dblclick', 'pointerdown', 'pointerup', 'touchstart', 'touchend',
    'mousedown', 'mouseup', 'keydown', 'keyup', 'input', 'change', 'contextmenu']) {
    shadow.addEventListener(type, event => event.stopPropagation());
  }
  let sheet, shade, hold, tap, drag, suppress, noticeTimer, unmount, busy = false;
  let mode = 'panel', preference = 'system', panelCSS;
  const send = type => tabNestSend(type, { host: location.hostname });
  let reminder, reminderTimer, checked = false, generation = 0, entryEnabled = false;
  function dismissReminder() {
    clearTimeout(reminderTimer);
    reminder?.remove();
    reminder = null;
  }
  function showReminder({ id, pinned, seconds }, url) {
    const card = document.createElement('section');
    card.id = 'repeat';
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', '页匣重复标签页提醒');
    const title = document.createElement('div');
    title.setAttribute('role', 'status');
    const mark = document.createElement('strong');
    mark.textContent = '页匣 · 重复标签页';
    title.append(mark, pinned ? '此页面已打开，当前页已固定' : '此页面已在另一个标签页中打开');
    const row = document.createElement('section');
    const extra = document.createElement('aside');
    extra.hidden = true;
    function button(label, handler) {
      const node = document.createElement('button');
      node.type = 'button';
      node.textContent = label;
      node.onclick = event => {
        if (event.isTrusted && reminder === card) handler();
      };
      return node;
    }
    async function act(action) {
      dismissReminder();
      if (document.hidden || url !== location.href) return;
      try {
        const reply = await tabNestSend('duplicate', { action, id, url });
        if (reply.muted) notice('此网站已排除，可在设置中恢复');
      } catch (error) { notice(error.message); }
    }
    const dismiss = button('×', dismissReminder);
    dismiss.id = 'dismiss';
    dismiss.setAttribute('aria-label', '关闭提醒');
    const primary = pinned ? button('仅切换', () => act('switch')) : button('切换并关闭当前页', () => act('close'));
    primary.id = 'primary';
    const more = button('•••', () => {
      clearTimeout(reminderTimer);
      extra.hidden = !extra.hidden;
      more.setAttribute('aria-expanded', String(!extra.hidden));
    });
    more.id = 'more';
    more.setAttribute('aria-label', '更多重复页操作');
    more.setAttribute('aria-expanded', 'false');
    row.append(primary, more);
    if (!pinned) extra.append(button('仅切换', () => act('switch')));
    extra.append(button('保留两个标签页', dismissReminder), button('此网站不再提醒', () => act('mute')));
    card.append(title, dismiss, row, extra);
    card.onpointerdown = card.onfocusin = () => clearTimeout(reminderTimer);
    card.onkeydown = event => { if (event.key === 'Escape') dismissReminder(); };
    reminder = card;
    surface.append(card);
    if (seconds > 0) reminderTimer = setTimeout(dismissReminder, seconds * 1000);
  }
  function notice(message) {
    clearTimeout(noticeTimer);
    output.textContent = message;
    output.hidden = !message;
    if (message) noticeTimer = setTimeout(() => { output.hidden = true; }, 5000);
  }
  function updateEntry(config) {
    mode = config.mode;
    preference = config.theme || 'system';
    theme.set(preference);
    entryEnabled = config.enabled;
    entry.hidden = !!sheet || !entryEnabled;
    entry.style.left = config.edge === 'left' ? '10px' : 'auto';
    entry.style.right = config.edge === 'right' ? '10px' : 'auto';
  }
  async function refresh() {
    const request = ++generation;
    const checkURL = !checked && !document.hidden ? location.href : null;
    // User activation may carry over from a same-site navigation. Only cancel an
    // automatic switch for input during this check, or if the reply arrives late.
    const started = performance.now();
    let interacted = false;
    const markInput = () => { interacted = true; };
    if (checkURL) {
      window.addEventListener('pointerdown', markInput, true);
      window.addEventListener('keydown', markInput, true);
    }
    let config;
    try { config = await tabNestSend('entry', { host: location.hostname, checkURL, needStyle: !panelCSS }); }
    finally {
      window.removeEventListener('pointerdown', markInput, true);
      window.removeEventListener('keydown', markInput, true);
    }
    if (request !== generation || sheet) return;
    updateEntry(config);
    if (config.css) panelCSS = config.css;
    // Check once on first display, never on every focus or after closing the manager.
    const checking = checkURL === location.href && !document.hidden;
    if (checking) checked = true;
    const duplicate = checking && config.duplicate;
    hide.hidden = true;
    if (!config.enabled && !duplicate && !reminder) return host.remove();
    if (!host.isConnected) document.documentElement.append(host);
    if (duplicate?.auto) {
      if (!interacted && performance.now() - started < 2000) {
        await tabNestSend('duplicate', { action: 'auto', id: duplicate.id, url: checkURL });
      }
    } else if (duplicate) showReminder(duplicate, checkURL);
  }
  function close() {
    unmount?.();
    unmount = null;
    sheet?.remove(); shade?.remove();
    sheet = shade = null;
    entry.hidden = !entryEnabled;
    refresh().catch(() => {});
  }
  // Keep the chosen fraction only for this document, including after rotation.
  let sheetHeight = 70;
  function bindGrip(grip) {
    let start, moved;
    function resize(percent) {
      const minimum = Math.min(94, 32000 / host.clientHeight);
      sheetHeight = Math.max(minimum, Math.min(97, percent));
      sheet.style.height = sheetHeight + '%';
    }
    grip.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      moved = false;
      start = { id: event.pointerId, y: event.clientY, height: sheet.offsetHeight };
      grip.setPointerCapture(event.pointerId);
    };
    grip.onpointermove = event => {
      if (event.pointerId !== start?.id) return;
      const dy = start.y - event.clientY;
      if (!moved && Math.abs(dy) < 4) return;
      moved = true;
      resize(100 * (start.height + dy) / host.clientHeight);
    };
    grip.onlostpointercapture = grip.onpointercancel = grip.onpointerup = () => { start = null; };
    grip.onclick = event => {
      if (event.isTrusted && (!moved || !event.detail)) resize(sheetHeight > 82 ? 62 : 97);
    };
    grip.onkeydown = event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      resize(sheetHeight + (event.key === 'ArrowUp' ? 10 : -10));
    };
  }
  function showPanel(css) {
    dismissReminder();
    if (!css) throw new Error('未收到面板样式，请刷新网页后重试。');
    const styles = new CSSStyleSheet();
    styles.replaceSync(css);
    shade = document.createElement('div');
    shade.id = 'shade';
    shade.onclick = close;
    sheet = document.createElement('div');
    sheet.id = 'sheet';
    sheet.style.height = sheetHeight + '%';
    const root = sheet.attachShadow({ mode: 'closed' });
    root.adoptedStyleSheets = [styles];
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '页匣 · 标签管理');
    const main = document.createElement('main');
    panel.append(main);
    root.append(panel);
    surface.append(shade, sheet);
    entry.hidden = true;
    unmount = mountTabNest(main, close, bindGrip, preference, prefs => {
      updateEntry({ ...prefs, enabled: prefs.floating && !prefs.hiddenHosts.includes(location.hostname) });
    });
  }
  browser.runtime.onMessage?.addListener((message, sender) => {
    if (sender.id !== browser.runtime.id || sheet || busy) return;
    if (message.type === 'refreshEntry') { refresh().catch(() => {}); return; }
    if (message.type !== 'showPanel') return;
    if (!host.isConnected) document.documentElement.append(host);
    try { showPanel(message.css); }
    catch (error) { close(); notice('打开页匣失败：' + error.message); }
  });
  async function launch() {
    if (busy || sheet || !host.isConnected) return;
    dismissReminder();
    busy = true;
    notice('');
    entry.setAttribute('aria-busy', 'true');
    try {
      if (mode === 'page') {
        await tabNestSend('page');
      } else {
        // No native round trip on the tap path. The shell can show a retry
        // action even if Safari has discarded the background process.
        if (!panelCSS) panelCSS = (await tabNestSend('panelStyle')).css;
        if (!document.hidden && host.isConnected) showPanel(panelCSS);
      }
    } catch (error) {
      if (sheet) close();
      panelCSS = null;
      notice('打开页匣失败：' + error.message);
    } finally { entry.removeAttribute('aria-busy'); busy = false; }
  }
  entry.oncontextmenu = event => event.preventDefault();
  entry.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    clearTimeout(tap);
    suppress = !hide.hidden;
    hide.hidden = true;
    dismissReminder();
    drag = { id: event.pointerId, y: event.clientY, top: entry.offsetTop };
    hold = setTimeout(() => {
      suppress = true;
      hide.style.left = entry.style.left;
      hide.style.right = entry.style.right;
      hide.style.top = (entry.offsetTop > 70 ? entry.offsetTop - 54 : entry.offsetTop + 54) + 'px';
      hide.hidden = false;
    }, 600);
  };
  entry.onpointermove = event => {
    if (drag?.id !== event.pointerId || !hide.hidden) return;
    const dy = event.clientY - drag.y;
    if (!suppress && Math.abs(dy) < 10) return;
    suppress = true;
    clearTimeout(hold);
    if (event.buttons && !entry.hasPointerCapture(event.pointerId)) entry.setPointerCapture(event.pointerId);
    entry.style.top = Math.max(8, Math.min(innerHeight - 56, drag.top + dy)) / innerHeight * 100 + '%';
  };
  entry.onpointerup = entry.onpointercancel = event => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    clearTimeout(hold);
    if (event.type === 'pointercancel') suppress = true;
    // Some WebKit touch sequences finish without producing a synthetic click.
    if (event.isTrusted && !suppress && event.type === 'pointerup' && event.pointerType === 'touch') {
      tap = setTimeout(() => { suppress = true; launch(); }, 400);
    }
  };
  entry.onclick = event => {
    event.preventDefault();
    if (!event.isTrusted) return;
    clearTimeout(tap);
    if (!suppress || event.detail === 0) launch();
  };
  hide.onclick = async event => {
    event.preventDefault();
    if (!event.isTrusted) return;
    try { await send('hide'); host.remove(); } catch (error) { notice(error.message); }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      generation++;
      clearTimeout(tap);
      dismissReminder();
    } else if (!sheet) refresh().catch(() => {});
  });
  window.addEventListener('pagehide', dismissReminder);
  window.addEventListener('pageshow', event => {
    if (event.persisted && !sheet) refresh().catch(() => {});
  });
  window.addEventListener('hashchange', dismissReminder);
  window.addEventListener('popstate', dismissReminder);
  refresh().catch(() => {});
})();
