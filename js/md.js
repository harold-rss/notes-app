// Small markdown renderer for notes. Line-based on purpose: notes are written
// line by line, so single line breaks are kept as breaks.
// Checklist items carry data-line so tapping them can toggle the source line.

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(text, highlight) {
  let s = esc(text);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  s = s.replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
  s = s.replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  s = s.replace(/(^|\s)(#[\p{L}\p{N}_/]+)/gu, '$1<span class="tag">$2</span>');
  if (highlight) s = markText(s, highlight);
  return s;
}

// Wrap search matches in <mark>, only in text (not inside tags).
export function markText(html, terms) {
  if (!terms || !terms.length) return html;
  const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return html.split(/(<[^>]+>)/).map((part) => (part.startsWith('<') ? part : part.replace(re, '<mark>$1</mark>'))).join('');
}

export function render(body, { highlight } = {}) {
  const lines = (body || '').split('\n');
  const out = [];
  let list = null; // 'ul' | 'ol' | 'check'
  let para = [];

  const flushPara = () => {
    if (para.length) out.push(`<p>${para.join('<br>')}</p>`);
    para = [];
  };
  const closeList = () => {
    if (list) out.push(list === 'ol' ? '</ol>' : '</ul>');
    list = null;
  };
  const openList = (kind) => {
    if (list === kind) return;
    closeList();
    out.push(kind === 'ol' ? '<ol>' : kind === 'check' ? '<ul class="checklist">' : '<ul>');
    list = kind;
  };

  lines.forEach((raw, i) => {
    const line = raw.replace(/\s+$/, '');
    let m;
    if (!line.trim()) { flushPara(); closeList(); return; }
    if ((m = line.match(/^\s*!\[([^\]]*)\]\(([^)]+)\)\s*$/))) {
      flushPara(); closeList();
      out.push(`<img data-src="${esc(m[2])}" alt="${esc(m[1])}" loading="lazy">`);
    } else if ((m = line.match(/^\s*[-*]\s+\[([ xX])\]\s?(.*)$/))) {
      flushPara(); openList('check');
      const doneCls = m[1] !== ' ' ? ' class="done"' : '';
      out.push(`<li${doneCls} data-line="${i}"><span class="cb"></span><span>${inline(m[2], highlight)}</span></li>`);
    } else if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      flushPara(); closeList();
      out.push(`<h${m[1].length}>${inline(m[2], highlight)}</h${m[1].length}>`);
    } else if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
      flushPara(); openList('ul');
      out.push(`<li>${inline(m[1], highlight)}</li>`);
    } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      flushPara(); openList('ol');
      out.push(`<li>${inline(m[1], highlight)}</li>`);
    } else if ((m = line.match(/^>\s?(.*)$/))) {
      flushPara(); closeList();
      out.push(`<blockquote>${inline(m[1], highlight)}</blockquote>`);
    } else {
      closeList();
      para.push(inline(line, highlight));
    }
  });
  flushPara();
  closeList();
  return out.join('') || '<p class="empty">Tap to write…</p>';
}

// Flip "- [ ]" <-> "- [x]" on one line of the source.
export function toggleCheck(body, lineIndex) {
  const lines = body.split('\n');
  lines[lineIndex] = lines[lineIndex].replace(/\[([ xX])\]/, (_, c) => (c === ' ' ? '[x]' : '[ ]'));
  return lines.join('\n');
}

// Edit mode hides markdown "code": checklist lines show as a box character and image lines as a
// short photo marker. The saved file keeps normal markdown; these functions convert back and forth.
const imgLines = new Map(); // marker text -> original "![alt](path)" line
export function imgMarker(line) {
  const m = line.match(/assets\/([^)\s]+)\)/);
  const stem = (m ? m[1] : line).replace(/\.[^.]*$/, '').replace(/[^\w]/g, '').slice(0, 8);
  const mark = `▣ photo ${stem}`;
  imgLines.set(mark, line.trim());
  return mark;
}
export function toEdit(body) {
  return (body || '').split('\n').map((l) => {
    if (/^\s*!\[[^\]]*\]\([^)]+\)\s*$/.test(l)) return imgMarker(l);
    return l.replace(/^(\s*)[-*]\s+\[ \]\s?/, '$1☐ ').replace(/^(\s*)[-*]\s+\[[xX]\]\s?/, '$1☑ ');
  }).join('\n');
}
export function fromEdit(text) {
  return (text || '').split('\n').map((l) => {
    const t = l.trim();
    if (imgLines.has(t)) return imgLines.get(t);
    return l.replace(/^(\s*)☐\s?/, '$1- [ ] ').replace(/^(\s*)☑\s?/, '$1- [x] ');
  }).join('\n');
}
