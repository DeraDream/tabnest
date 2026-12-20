(() => {
  if (window !== top || browser.extension?.inIncognitoContext || !(document.body instanceof HTMLBodyElement)) return;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483646!important;pointer-events:none!important';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = new CSSStyleSheet();
  style.replaceSync(`
    * { box-sizing:border-box; font:15px -apple-system,system-ui,sans-serif }
    button { position:absolute; pointer-events:auto; border:none; cursor:pointer }
    #entry { width:46px; height:46px; top:64%; border-radius:16px; color:white; background:#087f73;
      box-shadow:0 4px 18px #08312e40, inset 0 0 0 1px #ffffff60; touch-action:none;
      -webkit-user-select:none; -webkit-touch-callout:none }
    #entry::before,#entry::after { content:''; position:absolute; width:16px; height:16px;
      border:2px solid; border-radius:5px; top:16px; left:10px }
    #entry::after { top:10px; left:16px; background:#087f73 }
    #hide { border-radius:12px; white-space:nowrap; padding:13px; background:#133b39; color:white }
    #shade { position:absolute; inset:0; background:#081f3066; pointer-events:auto; touch-action:none }
    #sheet { position:absolute; bottom:0; left:50%; transform:translateX(-50%); width:min(100%,600px);
      height:min(88%,800px); border-radius:24px 24px 0 0; overflow:hidden; pointer-events:auto }
    output { position:absolute; bottom:18%; left:10%; width:80%; text-align:center; color:white;
      background:#192d35; padding:12px; border-radius:12px }
  `);
  shadow.adoptedStyleSheets = [style];
  const entry = document.createElement('button');
  entry.id = 'entry';
  entry.setAttribute('aria-label', '打开页匣，长按可隐藏');
  const hide = document.createElement('button');
  hide.id = 'hide';
  entry.type = hide.type = 'button';
  hide.textContent = '在此网站隐藏页匣';
  hide.hidden = true;
  const output = document.createElement('output');
  output.hidden = true;
  shadow.append(entry, hide, output);

  // Do not let a site's delegated click/touch handlers navigate when the user taps our UI.
  for (const type of ['click', 'dblclick', 'pointerdown', 'pointerup', 'touchstart', 'touchend',
    'mousedown', 'mouseup', 'keydown', 'keyup', 'input', 'change', 'contextmenu']) {
    shadow.addEventListener(type, event => event.stopPropagation());
  }
  let sheet, shade, hold, tap, drag, suppress, noticeTimer, unmount, busy = false;
  const send = type => tabNestSend(type, { host: location.hostname });
  function notice(message) {
    clearTimeout(noticeTimer);
    output.textContent = message;
    output.hidden = !message;
    if (message) noticeTimer = setTimeout(() => { output.hidden = true; }, 5000);
  }
  async function refresh() {
    const config = await send('entry');
    if (sheet) return;
    if (!config.enabled) return host.remove();
    hide.hidden = true;
    entry.style.left = config.edge === 'left' ? '10px' : 'auto';
    entry.style.right = config.edge === 'right' ? '10px' : 'auto';
    if (!host.isConnected) document.documentElement.append(host);
  }
  function close() {
    unmount?.();
    unmount = null;
    sheet?.remove(); shade?.remove();
    sheet = shade = null;
    entry.hidden = false;
    refresh().catch(() => {});
  }
  function showPanel(css) {
    if (!css) throw new Error('未收到面板样式，请刷新网页后重试。');
    const styles = new CSSStyleSheet();
    styles.replaceSync(css);
    shade = document.createElement('div');
    shade.id = 'shade';
    shade.onclick = close;
    sheet = document.createElement('div');
    sheet.id = 'sheet';
    const root = sheet.attachShadow({ mode: 'closed' });
    root.adoptedStyleSheets = [styles];
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '页匣 · 标签管理');
    const main = document.createElement('main');
    panel.append(main);
    root.append(panel);
    shadow.append(shade, sheet);
    entry.hidden = true;
    unmount = mountTabNest(main, close);
  }
  browser.runtime.onMessage?.addListener((message, sender) => {
    if (message.type !== 'showPanel' || sender.id !== browser.runtime.id || sheet || busy) return;
    if (!host.isConnected) document.documentElement.append(host);
    try { showPanel(message.css); }
    catch (error) { close(); notice('打开页匣失败：' + error.message); }
  });
  async function launch() {
    if (busy || sheet || !host.isConnected) return;
    busy = true;
    const loading = setTimeout(() => notice('正在打开页匣…'), 250);
    try {
      const reply = await send('launch');
      notice('');
      if (!reply.page) showPanel(reply.css);
    } catch (error) {
      if (sheet) close();
      notice('打开页匣失败：' + error.message);
    } finally { clearTimeout(loading); busy = false; }
  }
  entry.oncontextmenu = event => event.preventDefault();
  entry.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    clearTimeout(tap);
    suppress = !hide.hidden;
    hide.hidden = true;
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
    if (document.hidden) clearTimeout(tap);
    else if (!sheet) refresh().catch(() => {});
  });
  refresh().catch(() => {});
})();
