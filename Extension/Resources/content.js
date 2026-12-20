(() => {
  if (window !== top || browser.extension?.inIncognitoContext || !(document.body instanceof HTMLBodyElement)) return;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483646!important;pointer-events:none!important';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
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
    iframe { position:absolute; bottom:0; left:50%; transform:translateX(-50%); width:min(100%,600px);
      height:min(88%,800px); border:none; border-radius:24px 24px 0 0; background:#f5f7f8; pointer-events:auto }
    output { position:absolute; bottom:18%; left:10%; width:80%; text-align:center; color:white;
      background:#192d35; padding:12px; border-radius:12px }
  `;
  const entry = document.createElement('button');
  entry.id = 'entry';
  entry.setAttribute('aria-label', '打开页匣，长按可隐藏');
  const hide = document.createElement('button');
  hide.id = 'hide';
  hide.textContent = '在此网站隐藏页匣';
  hide.hidden = true;
  shadow.append(style, entry, hide);
  let frame, shade, fallback, hold, drag, suppress, busy = false;
  const send = async type => {
    const reply = await browser.runtime.sendMessage({ type, host: location.hostname });
    if (!reply || reply.error) throw new Error(reply?.error || '请刷新网页或从扩展菜单打开页匣。');
    return reply;
  };
  function notice(error) {
    const output = document.createElement('output');
    output.textContent = error.message;
    shadow.append(output);
    setTimeout(() => output.remove(), 3500);
  }
  async function refresh() {
    const config = await send('entry');
    if (!config.enabled) return host.remove();
    hide.hidden = true;
    entry.style.left = config.edge === 'left' ? '10px' : 'auto';
    entry.style.right = config.edge === 'right' ? '10px' : 'auto';
    if (!host.isConnected) document.documentElement.append(host);
  }
  function close() {
    clearTimeout(fallback);
    frame?.remove(); shade?.remove();
    frame = shade = null;
    entry.hidden = false;
    refresh().catch(() => {});
  }
  async function fullPage() {
    close();
    try { await send('page'); } catch (error) { notice(error); }
  }
  window.addEventListener('message', event => {
    if (!frame || event.source !== frame.contentWindow) return;
    if (event.data === 'tabnest-ready') clearTimeout(fallback);
    if (event.data === 'tabnest-close') close();
    if (event.data === 'tabnest-fallback') fullPage();
  });
  async function launch() {
    if (busy || frame) return;
    busy = true;
    try {
      const reply = await send('launch');
      if (!reply.token) return;
      entry.hidden = true;
      shade = document.createElement('div');
      shade.id = 'shade';
      shade.onclick = close;
      frame = document.createElement('iframe');
      frame.title = '页匣 · 标签管理';
      frame.src = browser.runtime.getURL('panel.html') + '#' + reply.token;
      shadow.append(shade, frame);
      // Some sites disallow extension frames. Never leave a blank sheet over the page.
      fallback = setTimeout(fullPage, 4000);
    } catch (error) { notice(error); }
    finally { busy = false; }
  }
  entry.oncontextmenu = event => event.preventDefault();
  entry.onpointerdown = event => {
    if (!event.isPrimary) return;
    suppress = !hide.hidden;
    hide.hidden = true;
    entry.setPointerCapture(event.pointerId);
    drag = { y: event.clientY, top: entry.offsetTop };
    hold = setTimeout(() => {
      suppress = true;
      hide.style.left = entry.style.left;
      hide.style.right = entry.style.right;
      hide.style.top = (entry.offsetTop > 70 ? entry.offsetTop - 54 : entry.offsetTop + 54) + 'px';
      hide.hidden = false;
    }, 600);
  };
  entry.onpointermove = event => {
    if (!drag || !hide.hidden) return;
    const dy = event.clientY - drag.y;
    if (Math.abs(dy) < 6) return;
    suppress = true;
    clearTimeout(hold);
    entry.style.top = Math.max(8, Math.min(innerHeight - 56, drag.top + dy)) / innerHeight * 100 + '%';
  };
  entry.onpointerup = entry.onpointercancel = () => { drag = null; clearTimeout(hold); };
  entry.onclick = event => { if (!suppress || event.detail === 0) launch(); };
  hide.onclick = async () => {
    try { await send('hide'); host.remove(); } catch (error) { notice(error); }
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !frame) refresh().catch(() => {});
  });
  refresh().catch(() => {});
})();
