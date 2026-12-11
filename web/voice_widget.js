(function () {
  if (window.AyviaVoice) return;

  const LANGS = [
    { code: 'ru-RU', label: 'RU', title: 'Русский' },
    { code: 'hy-AM', label: 'HY', title: 'Հայերեն' },
    { code: 'en-US', label: 'EN', title: 'English' },
  ];

  const STYLE_ID = 'ayvia-voice-styles';
  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
      .ayv-vbar{display:none;max-width:780px;margin:0 auto 8px;padding:8px 12px;border-radius:12px;background:#13161e;border:1px solid rgba(227,192,74,.28);align-items:center;gap:10px;font-size:13px;color:#e5e7eb;flex-wrap:wrap}
      .ayv-vbar.show{display:flex}
      .ayv-vdot{width:9px;height:9px;border-radius:50%;background:#ff5b5b;box-shadow:0 0 8px #ff5b5b;animation:ayv-vblink 1s infinite;flex-shrink:0}
      .ayv-vbar.err .ayv-vdot{background:#f59e0b;box-shadow:none;animation:none}
      @keyframes ayv-vblink{50%{opacity:.35}}
      .ayv-vstat{flex:1;min-width:140px}
      .ayv-vlangs{display:flex;gap:4px}
      .ayv-vl{background:#1b1f2a;color:#9ca3af;border:1px solid rgba(255,255,255,.08);border-radius:7px;padding:3px 8px;font-size:11px;font-weight:700;cursor:pointer}
      .ayv-vl.on{background:linear-gradient(100deg,#f8e08a,#d6a23a);color:#140f04;border-color:transparent}
      .ayv-vcancel{background:transparent;color:#9ca3af;border:1px solid rgba(255,255,255,.1);border-radius:7px;padding:3px 9px;font-size:12px;cursor:pointer}
      .ayv-vcancel:hover{color:#fff;border-color:rgba(255,255,255,.25)}
    `;
    document.head.appendChild(st);
  }

  let recog = null;
  let active = false;
  let cancelled = false;
  let finalText = '';
  let interimText = '';
  let hideTimer = null;
  let lang = localStorage.getItem('ayvia_voice_lang') || 'ru-RU';

  function getBar() {
    ensureStyles();
    let bar = document.getElementById('ayvia-voice-bar');
    if (bar) return bar;

    const composer = document.querySelector('.composer');
    const cbox = document.querySelector('.cbox');
    if (!composer || !cbox) return null;

    bar = document.createElement('div');
    bar.id = 'ayvia-voice-bar';
    bar.className = 'ayv-vbar';
    bar.innerHTML =
      '<span class="ayv-vdot"></span>' +
      '<span class="ayv-vstat" id="ayvia-vstat">Слушаю…</span>' +
      '<div class="ayv-vlangs" id="ayvia-vlangs"></div>' +
      '<button type="button" class="ayv-vcancel" id="ayvia-vcancel">Отмена</button>';
    composer.insertBefore(bar, cbox);

    const langsBox = bar.querySelector('#ayvia-vlangs');
    LANGS.forEach((l) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ayv-vl' + (l.code === lang ? ' on' : '');
      b.textContent = l.label;
      b.title = l.title;
      b.onclick = () => {
        lang = l.code;
        localStorage.setItem('ayvia_voice_lang', lang);
        langsBox.querySelectorAll('.ayv-vl').forEach((btn, idx) => {
          btn.classList.toggle('on', LANGS[idx].code === lang);
        });
        if (active && recog) {
          cancelled = true;
          try { recog.stop(); } catch {}
          setTimeout(() => start(true), 120);
        }
      };
      langsBox.appendChild(b);
    });

    bar.querySelector('#ayvia-vcancel').onclick = () => {
      cancelled = true;
      stop();
      const inp = document.getElementById('input');
      if (inp && !finalText) {
        inp.value = '';
        if (typeof window.grow === 'function') window.grow(inp);
      }
      hideBar();
    };

    return bar;
  }

  function showStatus(text, isError) {
    const bar = getBar();
    if (!bar) return;
    clearTimeout(hideTimer);
    bar.classList.add('show');
    bar.classList.toggle('err', !!isError);
    const stat = bar.querySelector('#ayvia-vstat');
    if (stat) stat.textContent = text;
    if (isError) {
      hideTimer = setTimeout(hideBar, 4500);
    }
  }

  function hideBar() {
    const bar = document.getElementById('ayvia-voice-bar');
    if (bar) bar.classList.remove('show', 'err');
  }

  function setMicUi(on) {
    if (typeof window.micOn === 'function') window.micOn(on);
    const navMic = document.getElementById('navVoiceBtn');
    if (navMic) navMic.classList.toggle('on', on);
  }

  function stop() {
    active = false;
    setMicUi(false);
    if (recog) {
      try { recog.stop(); } catch {}
    }
  }

  function start(keepExisting) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      showStatus('Распознавание речи не поддерживается в этом браузере. Откройте сайт в Chrome или Edge.', true);
      return;
    }

    if (active && recog && !keepExisting) {
      // User clicked mic again to finish & send what was spoken so far
      stop();
      return;
    }

    const inp = document.getElementById('input');
    const baseText = keepExisting && inp ? inp.value.trim() : (inp ? inp.value.trim() : '');
    finalText = baseText;
    interimText = '';
    cancelled = false;

    const r = new SR();
    r.lang = lang;
    r.continuous = false;
    r.interimResults = true;
    r.maxAlternatives = 1;
    recog = r;
    active = true;
    setMicUi(true);
    showStatus('Слушаю (' + lang + ')… говорите', false);

    r.onresult = (e) => {
      let finals = '';
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const transcript = (e.results[i][0] && e.results[i][0].transcript) || '';
        if (e.results[i].isFinal) {
          finals += (finals ? ' ' : '') + transcript.trim();
        } else {
          interim += (interim ? ' ' : '') + transcript;
        }
      }
      if (finals) {
        finalText = [finalText, finals].filter(Boolean).join(' ').trim();
      }
      interimText = interim.trim();
      if (inp) {
        inp.value = [finalText, interimText].filter(Boolean).join(' ').trim();
        if (typeof window.grow === 'function') window.grow(inp);
      }
      if (interimText) {
        showStatus('Распознаю: «' + interimText.slice(0, 60) + '»', false);
      }
    };

    r.onerror = (e) => {
      active = false;
      setMicUi(false);
      recog = null;
      const err = e && e.error;
      if (err === 'aborted' || cancelled) return;
      const msgs = {
        'not-allowed': 'Доступ к микрофону запрещён. Разрешите микрофон в настройках браузера.',
        'service-not-allowed': 'Голосовой сервис заблокирован браузером.',
        'no-speech': 'Речь не распознана. Попробуйте говорить чуть громче.',
        'audio-capture': 'Микрофон не найден. Проверьте подключение устройства.',
        'network': 'Ошибка сети при распознавании речи.',
      };
      showStatus(msgs[err] || ('Ошибка микрофона: ' + (err || 'неизвестно')), true);
    };

    r.onend = () => {
      const wasCancelled = cancelled;
      active = false;
      setMicUi(false);
      recog = null;
      if (wasCancelled) {
        cancelled = false;
        return;
      }
      const textToSend = (inp ? inp.value : finalText).trim();
      hideBar();
      if (textToSend && typeof window.send === 'function') {
        if (typeof window.onVoiceSend === 'function') window.onVoiceSend(lang);
        window.send();
      }
    };

    try {
      r.start();
    } catch (err) {
      active = false;
      setMicUi(false);
      recog = null;
      showStatus('Не удалось запустить микрофон.', true);
    }
  }

  window.AyviaVoice = {
    start,
    stop,
    getLang: () => lang,
  };
})();
