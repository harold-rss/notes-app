// Swipe a bottom sheet down to close it.
// Drag down from anywhere on the sheet (while its list is scrolled to the top):
// the sheet follows your finger. Let go past about a third of its height, or
// flick down quickly, and it slides away; otherwise it springs back.
// close() is the app's own way of closing that sheet (so Back/history stay right).
export function swipeToClose(sheet, close, { wide = 1000 } = {}) {
  let d = null; // the drag in progress

  // The scrolling box under the finger inside the sheet (the sheet itself, or a list in it).
  const scroller = (el) => {
    for (; el && el !== sheet.parentElement; el = el.parentElement) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) return el;
      if (el === sheet) break;
    }
    return null;
  };

  sheet.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || innerWidth >= wide) { d = null; return; } // side panel on a wide screen
    if (e.target.closest('input, textarea, select, [contenteditable="true"], [data-noswipe]')) { d = null; return; }
    const t = e.touches[0];
    const box = scroller(e.target);
    d = { x: t.clientX, y: t.clientY, box, on: false, dy: 0, v: 0, lastY: t.clientY, lastT: e.timeStamp };
  }, { passive: true });

  sheet.addEventListener('touchmove', (e) => {
    if (!d) return;
    const t = e.touches[0];
    const dx = t.clientX - d.x;
    const dy = t.clientY - d.y;
    if (!d.on) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) { d = null; return; } // sideways: not ours
      if (dy < -6 || (d.box && d.box.scrollTop > 0)) { d = null; return; }       // scrolling the list
      if (dy < 8) return;
      d.on = true;
      d.y = t.clientY; // start from here so the sheet doesn't jump
      sheet.style.transition = 'none';
      sheet.style.animation = 'none';
    }
    e.preventDefault(); // the sheet moves, not the page behind it
    d.dy = Math.max(0, t.clientY - d.y);
    const dt = e.timeStamp - d.lastT;
    if (dt > 0) d.v = 0.7 * ((t.clientY - d.lastY) / dt) + 0.3 * d.v; // px per ms, smoothed
    d.lastY = t.clientY;
    d.lastT = e.timeStamp;
    sheet.style.transform = `translateY(${d.dy}px)`;
  }, { passive: false });

  const end = () => {
    if (!d) return;
    const { on, dy, v } = d;
    d = null;
    if (!on) return;
    const h = sheet.offsetHeight;
    sheet.style.transition = 'transform .16s ease-out';
    if (dy > Math.min(160, h * 0.33) || (v > 0.55 && dy > 24)) {
      sheet.style.transform = `translateY(${h + 40}px)`;
      setTimeout(() => {
        close();
        sheet.style.transition = '';
        sheet.style.transform = '';
        sheet.style.animation = '';
      }, 160);
    } else {
      sheet.style.transform = '';
      setTimeout(() => { sheet.style.transition = ''; sheet.style.animation = ''; }, 170);
    }
  };
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', end);
}
