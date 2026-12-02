// Doodle pad: finger/pen drawing on a canvas, exported as a PNG image.
// Strokes are kept as point lists so undo can simply redraw the rest.

const BG = '#183234';
const COLORS = ['#e3eeec', '#4cc3b5', '#f2c94c', '#e2705f', '#a98be8', '#6fcf6f'];

export class Doodle {
  constructor(canvas, colorBox, sizeBox) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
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
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) canvas.addEventListener(ev, () => this.end());
  }

  // Call when the doodle screen opens (canvas size is known then).
  reset() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.strokes = [];
    this.redraw();
  }

  point(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  start(e) {
    this.canvas.setPointerCapture(e.pointerId);
    this.current = { color: this.eraser ? BG : this.color, size: this.eraser ? 22 : this.size, pts: [this.point(e)] };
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
  get isEmpty() { return !this.strokes.some((s) => s.color !== BG); }

  redraw() {
    const { ctx } = this;
    const r = this.canvas.getBoundingClientRect();
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, r.width, r.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of this.strokes) {
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = s.size;
      const p = s.pts;
      if (p.length === 1) {
        ctx.beginPath();
        ctx.arc(p[0][0], p[0][1], s.size / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      // Smooth curve through the midpoints between samples.
      ctx.beginPath();
      ctx.moveTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length - 1; i++) {
        const mx = (p[i][0] + p[i + 1][0]) / 2;
        const my = (p[i][1] + p[i + 1][1]) / 2;
        ctx.quadraticCurveTo(p[i][0], p[i][1], mx, my);
      }
      ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
      ctx.stroke();
    }
  }

  // Crop to the drawn area (plus margin) so the image isn't mostly empty.
  toBlob() {
    const pts = this.strokes.filter((s) => s.color !== BG).flatMap((s) => s.pts.map(([x, y]) => [x, y, s.size]));
    const r = this.canvas.getBoundingClientRect();
    const pad = 24;
    const x0 = Math.max(0, Math.min(...pts.map((p) => p[0] - p[2])) - pad);
    const y0 = Math.max(0, Math.min(...pts.map((p) => p[1] - p[2])) - pad);
    const x1 = Math.min(r.width, Math.max(...pts.map((p) => p[0] + p[2])) + pad);
    const y1 = Math.min(r.height, Math.max(...pts.map((p) => p[1] + p[2])) + pad);
    const scale = this.canvas.width / r.width;
    const out = document.createElement('canvas');
    out.width = Math.round((x1 - x0) * scale);
    out.height = Math.round((y1 - y0) * scale);
    out.getContext('2d').drawImage(this.canvas, x0 * scale, y0 * scale, out.width, out.height, 0, 0, out.width, out.height);
    return new Promise((resolve) => out.toBlob(resolve, 'image/png'));
  }
}
