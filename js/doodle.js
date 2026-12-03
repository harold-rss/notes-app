// Doodle pad: a square of matt charcoal "paper", exported as a square JPG that is inserted
// where the cursor was.
//
// Points are stored as fractions of the square (0..1), not pixels. If the square changes size
// (keyboard closing, phone rotating), the drawing is simply redrawn at the new size, so the
// line always stays under the finger. A ResizeObserver catches every size change.
// Ink is drawn on its own transparent layer, so the eraser removes ink and the paper
// underneath stays uniform.

const COLORS = ['#eeede8', '#4cc3b5', '#f2c94c', '#e2705f', '#a98be8', '#6fcf6f'];
const REF = 360;        // stroke sizes are in px for a 360px-wide square, scaled from there
const EXPORT = 1080;    // exported image is 1080 x 1080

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
function paint(canvas, strokes, px) {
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
  out.drawImage(ink, 0, 0);
}

export class Doodle {
  constructor(canvas, colorBox, sizeBox) {
    this.canvas = canvas;
    this.wrap = canvas.parentElement;
    this.strokes = [];
    this.current = null;
    this.color = COLORS[0];
    this.size = 5;
    this.eraser = false;

    colorBox.innerHTML = COLORS.map((c, i) => `<button data-color="${c}" style="background:${c}" class="${i ? '' : 'active'}" aria-label="Colour ${i + 1}"></button>`).join('');
    colorBox.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      this.color = b.dataset.color;
      this.eraser = false;
      colorBox.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
      sizeBox.querySelector('.eraser').classList.remove('active');
      if (!sizeBox.querySelector('.active')) sizeBox.querySelector('[data-size="5"]').classList.add('active');
    });
    sizeBox.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.size === 'eraser') {
        this.eraser = true;
        colorBox.querySelectorAll('button').forEach((x) => x.classList.remove('active'));
      } else {
        this.size = Number(b.dataset.size);
        if (this.eraser) {
          this.eraser = false;
          colorBox.querySelector(`[data-color="${this.color}"]`)?.classList.add('active');
        }
      }
      sizeBox.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
    });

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
  reset() {
    this.strokes = [];
    this.current = null;
    this.fit();
  }

  // Finger position as a fraction of the square, measured fresh on every event.
  point(e) {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }

  start(e) {
    e.preventDefault();
    this.canvas.setPointerCapture(e.pointerId);
    this.current = { erase: this.eraser, color: this.color, size: this.eraser ? 22 : this.size, pts: [this.point(e)] };
    this.strokes.push(this.current);
    this.redraw();
  }

  move(e) {
    if (!this.current) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of events) this.current.pts.push(this.point(ev));
    this.redraw();
  }

  end() { this.current = null; }

  undo() { this.strokes.pop(); this.redraw(); }
  clear() { this.strokes = []; this.redraw(); }
  get isEmpty() { return !this.strokes.some((s) => !s.erase); }

  redraw() { paint(this.canvas, this.strokes, this.canvas.width); }

  // The whole square, drawn fresh at a fixed size (independent of the screen).
  toBlob() {
    const out = document.createElement('canvas');
    out.width = out.height = EXPORT;
    paint(out, this.strokes, EXPORT);
    return new Promise((resolve) => out.toBlob(resolve, 'image/jpeg', 0.9));
  }
}
