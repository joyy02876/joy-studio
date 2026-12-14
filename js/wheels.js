const WEDGES = 180;

export function createWheel(canvas, onChange) {
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  let size = 146;
  let state = { h: 0, s: 0 };
  let dragging = false;
  let lastTap = 0;
  let ro = null;
  let ready = false;

  function draw() {
    const R = size / 2 - 3;
    const cx = size / 2;
    const cy = size / 2;
    ctx.clearRect(0, 0, size, size);
    for (let i = 0; i < WEDGES; i++) {
      const a0 = -Math.PI / 2 + (i / WEDGES) * Math.PI * 2;
      const a1 = -Math.PI / 2 + ((i + 1.2) / WEDGES) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R, a0, a1);
      ctx.closePath();
      ctx.fillStyle = `hsl(${Math.round((i / WEDGES) * 360)} 100% 50%)`;
      ctx.fill();
    }
    const white = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    white.addColorStop(0, 'rgba(250,250,252,0.96)');
    white.addColorStop(0.45, 'rgba(250,250,252,0.55)');
    white.addColorStop(1, 'rgba(250,250,252,0)');
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = white;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const a = -Math.PI / 2 + (state.h / 360) * Math.PI * 2;
    const d = (state.s / 100) * R;
    const hx = cx + Math.cos(a) * d;
    const hy = cy + Math.sin(a) * d;
    ctx.beginPath();
    ctx.arc(hx, hy, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(12,12,14,0.35)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(hx, hy, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
  }

  function layout() {
    const rect = canvas.getBoundingClientRect();
    const next = Math.round(rect.width) || size;
    if (next === size && ready) { draw(); return; }
    size = next;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ready = true;
    draw();
  }

  function apply(ev) {
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const cx = size / 2;
    const cy = size / 2;
    const R = size / 2 - 3;
    const dx = x - cx;
    const dy = y - cy;
    const dist = Math.hypot(dx, dy);
    const s = Math.min(1, dist / R) * 100;
    const deg = (Math.atan2(dy, dx) * 180 / Math.PI + 90 + 360) % 360;
    state = { h: Math.round(deg) % 360, s: Math.round(s) };
    draw();
    onChange(state);
  }

  function down(ev) {
    ev.preventDefault();
    const now = performance.now();
    if (now - lastTap < 330) {
      lastTap = 0;
      dragging = false;
      state = { h: 0, s: 0 };
      draw();
      onChange(state, true);
      return;
    }
    lastTap = now;
    dragging = true;
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    apply(ev);
  }

  function move(ev) {
    if (!dragging) return;
    ev.preventDefault();
    apply(ev);
  }

  function up(ev) {
    dragging = false;
    try { canvas.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
  }

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);

  if ('ResizeObserver' in window) {
    ro = new ResizeObserver(layout);
    ro.observe(canvas);
  }
  requestAnimationFrame(layout);

  return {
    setState(next) {
      state = { h: Math.max(0, Math.min(359, Math.round(next.h || 0))), s: Math.max(0, Math.min(100, Math.round(next.s || 0))) };
      draw();
    },
    redraw: layout,
    destroy() {
      if (ro) ro.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
    },
  };
}
