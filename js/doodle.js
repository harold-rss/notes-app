// Doodle pad: a square of matt charcoal "paper", exported as a square JPG that is inserted
// where the cursor was.
//
// Points are stored as fractions of the square (0..1), not pixels. If the square changes size
// (keyboard closing, phone rotating), the drawing is simply redrawn at the new size, so the
// line always stays under the finger. A ResizeObserver catches every size change.
// Ink is drawn on its own transparent layer, so the eraser removes ink and the paper
// underneath stays uniform.

const COLORS = ['#eeede8', '#4cc3b5', '#5b9cf5', '#6fcf6f', '#f2c94c', '#ff8a3d', '#e2705f', '#a98be8'];
const REF = 360;        // stroke sizes are in px for a 360px-wide square, scaled from there
const EXPORT = 1080;    // exported image is 1080 x 1080

// Shortest distance from (x, y) to a stroke's polyline (all in square fractions).
function distToStroke(pts, x, y) {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[Math.min(i + 1, pts.length - 1)];
    const dx = bx - ax, dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return best;
}

// Paper tile: flat paper colour with a barely visible fine grain (matt, no blotches).
let tile = null;
function paperTile() {
  if (tile) return tile;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.round((rnd() - 0.5) * 4); // -2..2
    img.data[i] = 43 + v; img.data[i + 1] = 44 + v; img.data[i + 2] = 46 + v; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  tile = c;
  return c;
}

// Draw strokes onto a canvas whose bitmap is `px` pixels square.
let inkLayer = null;
function paint(canvas, strokes, px, base) {
  if (!inkLayer || inkLayer.width !== px) {
    inkLayer = document.createElement('canvas');
    inkLayer.width = inkLayer.height = px;
  }
  const ink = inkLayer;
  const ctx = ink.getContext('2d');
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, px, px);
  const k = px / REF;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strokes) {
    ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
    ctx.strokeStyle = ctx.fillStyle = s.color;
    ctx.lineWidth = s.size * k;
    const p = s.pts.map(([x, y]) => [x * px, y * px]);
    if (p.length === 1) {
      ctx.beginPath();
      ctx.arc(p[0][0], p[0][1], (s.size * k) / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    // Smooth curve through the midpoints between samples.
    ctx.beginPath();
    ctx.moveTo(p[0][0], p[0][1]);
    for (let i = 1; i < p.length - 1; i++) {
      ctx.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
    }
    ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
    ctx.stroke();
  }
  const out = canvas.getContext('2d');
  out.setTransform(1, 0, 0, 1, 0, 0);
  out.fillStyle = out.createPattern(paperTile(), 'repeat');
  out.fillRect(0, 0, px, px);
  if (base) { // a picture being drawn on: fitted inside the square
    const k2 = Math.min(px / base.width, px / base.height);
    const w = base.width * k2, h = base.height * k2;
    out.drawImage(base, (px - w) / 2, (px - h) / 2, w, h);
  }
  out.drawImage(ink, 0, 0);
}

export class Doodle {
  constructor(canvas, colorBox, sizeBox) {
    this.canvas = canvas;
    this.wrap = canvas.parentElement;
    this.strokes = [];
    this.history = []; // undo steps: {add: stroke} or {removed: [{stroke, index}]}
    this.current = null;
    this.color = COLORS[0];
    this.size = 5;
    this.mode = 'pen'; // 'pen' | 'rub' (rubber) | 'line' (erase whole lines) | 'cover' (paint background grey)

    const $ = (sel) => document.querySelector(sel);
    const popSize = $('#doodle-pop-size');
    const popErase = $('#doodle-pop-erase');
    const sizeBtn = $('#doodle-size-btn');
    const eraseBtn = $('#doodle-erase-btn');
    const closePops = () => { popSize.classList.add('hidden'); popErase.classList.add('hidden'); };
    const toggle = (pop) => { const open = pop.classList.contains('hidden'); closePops(); pop.classList.toggle('hidden', !open); };
    this.closePops = closePops;

    // Show which tool is active on the two toolbar buttons and in the colour row.
    const showMode = () => {
      sizeBtn.classList.toggle('active', this.mode === 'pen');
      eraseBtn.classList.toggle('active', this.mode !== 'pen');
      colorBox.querySelectorAll('button').forEach((x) => x.classList.toggle('active', this.mode === 'pen' && x.dataset.color === this.color));
      const d = Math.min(16, this.size + 2);
      sizeBtn.querySelector('.dot').style.cssText = `width:${d}px;height:${d}px;background:${this.color}`;
      eraseBtn.innerHTML = popErase.querySelector(`[data-erase="${this.mode === 'pen' ? 'rub' : this.mode}"] svg`).outerHTML;
      popErase.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x.dataset.erase === this.mode));
      popSize.querySelectorAll('button').forEach((x) => x.classList.toggle('active', Number(x.dataset.size) === this.size));
    };
    this.showMode = showMode;

    colorBox.innerHTML = COLORS.map((c, i) => `<button data-color="${c}" style="background:${c}" aria-label="Colour ${i + 1}"></button>`).join('');
    colorBox.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      this.color = b.dataset.color;
      this.mode = 'pen';
      closePops();
      showMode();
    });
    sizeBtn.addEventListener('click', () => toggle(popSize));
    eraseBtn.addEventListener('click', () => toggle(popErase));
    popSize.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      this.size = Number(b.dataset.size);
      this.mode = 'pen';
      closePops();
      showMode();
    });
    popErase.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      this.mode = b.dataset.erase;
      closePops();
      showMode();
    });
    showMode();

    canvas.addEventListener('pointerdown', (e) => this.start(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, () => this.end());

    // Any change in the available space: resize the square and redraw (strokes are kept).
    new ResizeObserver(() => this.fit()).observe(this.wrap);
  }

  // Make the canvas the largest square that fits, with a crisp bitmap.
  fit() {
    const r = this.wrap.getBoundingClientRect();
    const side = Math.floor(Math.min(r.width - 24, r.height - 12)); // 12px margin each side
    if (side <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.style.width = this.canvas.style.height = side + 'px';
    const px = Math.round(side * dpr);
    if (this.canvas.width !== px) this.canvas.width = this.canvas.height = px;
    this.redraw();
  }

  // Call when the doodle screen opens.
  reset(edit) {
    this.strokes = edit?.strokes || []; // strokes of a doodle being edited
    this.base = edit?.base || null;     // or a plain picture to draw on
    this.history = [];
    this.current = null;
    this.closePops();
    this.fit();
  }

  // Finger position as a fraction of the square, measured fresh on every event.
  point(e) {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }

  start(e) {
    e.preventDefault();
    this.closePops();
    this.canvas.setPointerCapture(e.pointerId);
    if (this.mode === 'line') {
      this.current = { removing: [] }; // one undo step for everything wiped in this swipe
      this.history.push({ removed: this.current.removing });
      this.eraseLinesAt(this.point(e));
      return;
    }
    const rub = this.mode === 'rub', cover = this.mode === 'cover';
    this.current = { erase: rub, color: cover ? this.paperColor() : this.color, size: rub || cover ? 22 : this.size, pts: [this.point(e)] };
    if (cover) this.current.cover = true;
    this.strokes.push(this.current);
    this.history.push({ add: this.current });
    this.redraw();
  }

  move(e) {
    if (!this.current) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    if (this.current.removing) { for (const ev of events) this.eraseLinesAt(this.point(ev)); return; }
    for (const ev of events) this.current.pts.push(this.point(ev));
    this.redraw();
  }

  end() {
    if (this.current?.removing && !this.current.removing.length) this.history.pop(); // touched nothing
    this.current = null;
  }

  // Whole-line eraser: remove every drawn line the finger touches (rubber marks are left alone).
  eraseLinesAt([x, y]) {
    const r = this.canvas.getBoundingClientRect();
    const reach = 10 / r.width; // finger tolerance: 10px on screen
    let hit = false;
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i];
      if (s.erase) continue;
      const half = (s.size / REF) / 2;
      if (distToStroke(s.pts, x, y) <= half + reach) {
        this.current.removing.push({ stroke: s, index: i });
        this.strokes.splice(i, 1);
        hit = true;
      }
    }
    if (hit) this.redraw();
  }

  undo() {
    const step = this.history.pop();
    if (!step) return;
    if (step.add) this.strokes.splice(this.strokes.lastIndexOf(step.add), 1);
    // Put erased lines back in their original places (reverse order of removal).
    if (step.removed) for (const { stroke, index } of [...step.removed].reverse()) this.strokes.splice(index, 0, stroke);
    this.redraw();
  }

  clear() {
    if (!this.strokes.length) return;
    this.history.push({ removed: this.strokes.map((stroke, index) => ({ stroke, index })).reverse() });
    this.strokes = [];
    this.redraw();
  }

  get isEmpty() { return !this.base && !this.strokes.some((s) => !s.erase && !s.cover); }

  // Background colour for the cover brush: the paper grey, or on a picture being drawn on, the
  // colour of the picture's corners (its own background, e.g. an old Huawei doodle).
  paperColor() {
    if (!this.base) return '#2b2c2e';
    if (this._baseColor?.img === this.base) return this._baseColor.color;
    const c = document.createElement('canvas');
    c.width = this.base.width; c.height = this.base.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(this.base, 0, 0);
    const px = [[2, 2], [c.width - 3, 2], [2, c.height - 3], [c.width - 3, c.height - 3]].map(([x, y]) => g.getImageData(x, y, 1, 1).data);
    const mid = (i) => px.map((p) => p[i]).sort((a, b) => a - b)[1]; // middle value ignores one odd corner
    const color = '#' + [0, 1, 2].map((i) => mid(i).toString(16).padStart(2, '0')).join('');
    this._baseColor = { img: this.base, color };
    return color;
  }
  get changed() { return this.history.length > 0; }

  // Strokes for saving (points rounded to keep the file small).
  toJSON() {
    const r = (v) => Math.round(v * 10000) / 10000;
    return this.strokes.map((s) => ({ ...s, pts: s.pts.map(([x, y]) => [r(x), r(y)]) }));
  }

  redraw() { paint(this.canvas, this.strokes, this.canvas.width, this.base); }

  // The whole square, drawn fresh at a fixed size (independent of the screen).
  toBlob() {
    const out = document.createElement('canvas');
    out.width = out.height = EXPORT;
    paint(out, this.strokes, EXPORT, this.base);
    return new Promise((resolve) => out.toBlob(resolve, 'image/jpeg', 0.9));
  }
}
