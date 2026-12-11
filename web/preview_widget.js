(function () {
  if (window.AyviaPreview) return;

  const STYLE_ID = 'ayvia-preview-styles';
  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
      .ayv-pv-wrap{margin-top:14px;width:min(680px,74vw);max-width:100%;border:1px solid rgba(227,192,74,.24);border-radius:14px;overflow:hidden;background:#0b0d11;white-space:normal}
      .ayv-pv-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:8px 10px;background:#15181f;border-bottom:1px solid rgba(255,255,255,.07)}
      .ayv-pv-title{font-size:12px;color:#878d9c;margin-right:auto;padding-left:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:200px}
      .ayv-pv-btn{background:#1d212b;color:#d1d5db;border:1px solid rgba(255,255,255,.08);border-radius:8px;padding:5px 10px;font-size:12px;font-weight:600;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:5px;transition:border-color .15s,background .15s,color .15s}
      .ayv-pv-btn:hover{border-color:rgba(233,196,90,.55);color:#f3eff6}
      .ayv-pv-btn.on{background:linear-gradient(100deg,#f8e08a,#d6a23a);color:#140f04;border-color:transparent}
      .ayv-pv-stage{padding:14px;background:radial-gradient(circle at 50% 0%,rgba(233,196,90,.06),transparent 70%),#090a0e;display:flex;justify-content:center;align-items:flex-start;overflow-x:auto}
      .ayv-pv-stage.pc{padding:0}
      .ayv-pv-framebox{width:100%;transition:width .28s cubic-bezier(.4,0,.2,1),border-radius .28s,padding .28s,box-shadow .28s;position:relative;background:#fff}
      .ayv-pv-framebox.phone{width:390px;max-width:100%;background:#181b22;padding:12px 10px 14px;border-radius:28px;border:2px solid rgba(233,196,90,.32);box-shadow:0 16px 42px rgba(0,0,0,.65)}
      .ayv-pv-notch{display:none;width:84px;height:6px;border-radius:999px;background:#2b303d;margin:0 auto 10px}
      .ayv-pv-framebox.phone .ayv-pv-notch{display:block}
      .ayv-pv-iframe{display:block;width:100%;height:520px;border:0;background:#fff;transition:height .28s,border-radius .28s}
      .ayv-pv-framebox.phone .ayv-pv-iframe{height:580px;border-radius:18px}
    `;
    document.head.appendChild(st);
  }

  function render(container, opts) {
    ensureStyles();
    const url = opts.url;
    const isMobile = !!opts.isMobile;
    const title = opts.title || 'Живой предпросмотр';

    const wrap = document.createElement('div');
    wrap.className = 'ayv-pv-wrap';

    const bar = document.createElement('div');
    bar.className = 'ayv-pv-bar';

    const label = document.createElement('span');
    label.className = 'ayv-pv-title';
    label.textContent = title;
    bar.appendChild(label);

    const btnPc = document.createElement('button');
    btnPc.type = 'button';
    btnPc.className = 'ayv-pv-btn';
    btnPc.textContent = '🖥️ ПК';

    const btnMob = document.createElement('button');
    btnMob.type = 'button';
    btnMob.className = 'ayv-pv-btn';
    btnMob.textContent = '📱 Телефон';

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.className = 'ayv-pv-btn';
    btnReload.textContent = '🔄 Обновить';

    const btnFull = document.createElement('a');
    btnFull.className = 'ayv-pv-btn';
    btnFull.href = url;
    btnFull.target = '_blank';
    btnFull.rel = 'noopener';
    btnFull.textContent = '↗️ На весь экран';

    bar.appendChild(btnPc);
    bar.appendChild(btnMob);
    bar.appendChild(btnReload);
    bar.appendChild(btnFull);
    wrap.appendChild(bar);

    const stage = document.createElement('div');
    stage.className = 'ayv-pv-stage';

    const framebox = document.createElement('div');
    framebox.className = 'ayv-pv-framebox';

    const notch = document.createElement('div');
    notch.className = 'ayv-pv-notch';
    framebox.appendChild(notch);

    const iframe = document.createElement('iframe');
    iframe.className = 'ayv-pv-iframe';
    iframe.src = url;
    iframe.setAttribute('loading', 'lazy');
    iframe.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-popups allow-same-origin');
    framebox.appendChild(iframe);

    stage.appendChild(framebox);
    wrap.appendChild(stage);

    function setMode(mode) {
      const mobile = mode === 'phone';
      btnPc.classList.toggle('on', !mobile);
      btnMob.classList.toggle('on', mobile);
      stage.classList.toggle('pc', !mobile);
      framebox.classList.toggle('phone', mobile);
    }

    btnPc.onclick = () => setMode('pc');
    btnMob.onclick = () => setMode('phone');
    btnReload.onclick = () => {
      const sep = url.includes('?') ? '&' : '?';
      iframe.src = url + sep + '_r=' + Date.now();
    };

    setMode(isMobile ? 'phone' : 'pc');
    container.appendChild(wrap);
    return wrap;
  }

  window.AyviaPreview = { render };
})();
