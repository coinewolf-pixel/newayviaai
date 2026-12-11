(function () {
  if (window.AyviaMarkdown) return;

  function esc(s) {
    return (s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function renderInline(text) {
    let out = esc(text);
    // Inline code
    out = out.replace(/`([^`\n]+)`/g, '<code class="ayv-icode">$1</code>');
    // Links [label](https://...)
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener" class="ayv-link">$1</a>');
    // Bold
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    // Italic
    out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    return out;
  }

  function renderToElement(container, rawText) {
    container.innerHTML = '';
    const text = String(rawText || '');
    const codeFenceRe = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let match;

    function appendProse(chunk) {
      const lines = chunk.split(/\r?\n/);
      let i = 0;
      while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
          i++;
          continue;
        }

        // Heading
        const hm = trimmed.match(/^(#{1,4})\s+(.+)$/);
        if (hm) {
          const h = document.createElement('div');
          h.className = 'ayv-md-h ayv-md-h' + hm[1].length;
          h.innerHTML = renderInline(hm[2]);
          container.appendChild(h);
          i++;
          continue;
        }

        // Unordered list
        if (/^[-*•]\s+/.test(trimmed)) {
          const ul = document.createElement('ul');
          ul.className = 'ayv-md-list';
          while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
            const li = document.createElement('li');
            li.innerHTML = renderInline(lines[i].replace(/^\s*[-*•]\s+/, ''));
            ul.appendChild(li);
            i++;
          }
          container.appendChild(ul);
          continue;
        }

        // Ordered list
        if (/^\d+\.\s+/.test(trimmed)) {
          const ol = document.createElement('ol');
          ol.className = 'ayv-md-list';
          while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
            const li = document.createElement('li');
            li.innerHTML = renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''));
            ol.appendChild(li);
            i++;
          }
          container.appendChild(ol);
          continue;
        }

        // Paragraph (collect contiguous plain lines)
        const paraLines = [];
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^#{1,4}\s+/.test(lines[i].trim()) &&
          !/^\s*[-*•]\s+/.test(lines[i]) &&
          !/^\s*\d+\.\s+/.test(lines[i])
        ) {
          paraLines.push(renderInline(lines[i]));
          i++;
        }
        const p = document.createElement('p');
        p.className = 'ayv-md-p';
        p.innerHTML = paraLines.join('<br>');
        container.appendChild(p);
      }
    }

    while ((match = codeFenceRe.exec(text)) !== null) {
      if (match.index > lastIdx) {
        appendProse(text.slice(lastIdx, match.index));
      }
      const lang = (match[1] || 'code').trim();
      const code = match[2].replace(/\n$/, '');

      const block = document.createElement('div');
      block.className = 'ayv-codeblock';

      const head = document.createElement('div');
      head.className = 'ayv-codehead';
      const langSpan = document.createElement('span');
      langSpan.textContent = lang;
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'ayv-codecopy';
      copyBtn.textContent = 'Копировать';
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(code);
          copyBtn.textContent = '✓ Скопировано';
          setTimeout(() => { copyBtn.textContent = 'Копировать'; }, 1600);
        } catch {}
      };
      head.appendChild(langSpan);
      head.appendChild(copyBtn);

      const pre = document.createElement('pre');
      const codeEl = document.createElement('code');
      codeEl.textContent = code;
      pre.appendChild(codeEl);

      block.appendChild(head);
      block.appendChild(pre);
      container.appendChild(block);

      lastIdx = match.index + match[0].length;
    }

    if (lastIdx < text.length) {
      appendProse(text.slice(lastIdx));
    }
  }

  window.AyviaMarkdown = { renderToElement };
})();
