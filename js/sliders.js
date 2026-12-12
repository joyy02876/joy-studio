const DOUBLE_TAP_MS = 320;
const TAP_SLOP_PX = 6;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function roundTo(v, step) {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)));
  return Number(v.toFixed(decimals));
}

export function createSlider({
  key, label, min = -100, max = 100, step = 1, def = 0,
  format = (v) => `${v}`, onInput,
}) {
  const el = document.createElement('div');
  el.className = 'slider';
  el.tabIndex = 0;
  el.dataset.key = key;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', label);
  el.setAttribute('aria-valuemin', String(min));
  el.setAttribute('aria-valuemax', String(max));
  el.innerHTML = `
    <div class="slider-head">
      <span class="lbl">${label}</span>
      <output></output>
    </div>
    <div class="track"><div class="fill"></div><div class="thumb"></div></div>`;

  const track = el.querySelector('.track');
  const fill = el.querySelector('.fill');
  const thumb = el.querySelector('.thumb');
  const output = el.querySelector('output');

  let value = roundTo(clamp(def, min, max), step);
  let dragging = false;
  let moved = false;
  let relative = false;
  let startX = 0;
  let startValue = value;
  let lastTapUp = 0;

  const zeroRatio = (def - min) / (max - min);

  function paint() {
    const r = (value - min) / (max - min);
    thumb.style.left = `${r * 100}%`;
    if (r >= zeroRatio) {
      fill.style.left = `${zeroRatio * 100}%`;
      fill.style.width = `${(r - zeroRatio) * 100}%`;
    } else {
      fill.style.left = `${r * 100}%`;
      fill.style.width = `${(zeroRatio - r) * 100}%`;
    }
    output.textContent = format(value);
    el.classList.toggle('mod', value !== roundTo(def, step));
    el.setAttribute('aria-valuenow', String(value));
    el.setAttribute('aria-valuetext', format(value));
  }

  function set(v, notify = true) {
    const next = roundTo(clamp(v, min, max), step);
    if (next === value) return;
    value = next;
    paint();
    if (notify) onInput?.(value);
  }

  function reset() {
    if (value === roundTo(def, step)) return;
    el.classList.add('animate');
    set(def);
    window.setTimeout(() => el.classList.remove('animate'), 180);
  }

  function valueAt(clientX, fine) {
    const rect = track.getBoundingClientRect();
    const x = clamp(clientX - rect.left, 0, rect.width);
    if (fine) {
      const delta = ((x - startX) / rect.width) * (max - min) * 0.12;
      return startValue + delta;
    }
    return min + (x / rect.width) * (max - min);
  }

  track.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    const now = performance.now();
    if (now - lastTapUp < DOUBLE_TAP_MS) {
      lastTapUp = 0;
      reset();
      return;
    }
    el.focus({ preventScroll: true });
    el.classList.remove('animate');
    el.classList.add('active');
    track.setPointerCapture(e.pointerId);
    dragging = true;
    moved = false;
    startX = e.clientX;
    startValue = value;
    const rect = track.getBoundingClientRect();
    const thumbX = rect.left + ((value - min) / (max - min)) * rect.width;
    relative = Math.abs(e.clientX - thumbX) <= 12;
    if (!relative) set(valueAt(e.clientX, e.shiftKey));
  });

  track.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    if (Math.abs(e.clientX - startX) > TAP_SLOP_PX) moved = true;
    if (relative) {
      const rect = track.getBoundingClientRect();
      const scale = e.shiftKey ? 0.12 : 1;
      set(startValue + ((e.clientX - startX) / rect.width) * (max - min) * scale);
    } else {
      set(valueAt(e.clientX, e.shiftKey));
    }
  });

  function endDrag(e) {
    if (!dragging) return;
    dragging = false;
    el.classList.remove('active');
    if (!moved) lastTapUp = performance.now();
    else lastTapUp = 0;
    if (track.hasPointerCapture?.(e.pointerId)) track.releasePointerCapture(e.pointerId);
  }
  track.addEventListener('pointerup', endDrag);
  track.addEventListener('pointercancel', endDrag);

  el.addEventListener('dblclick', (e) => {
    e.preventDefault();
    reset();
  });

  el.addEventListener('keydown', (e) => {
    const fine = e.shiftKey ? 5 : 1;
    let next = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = value + step * fine;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = value - step * fine;
    else if (e.key === 'Home') next = min;
    else if (e.key === 'End') next = max;
    if (next === null) return;
    e.preventDefault();
    el.classList.remove('animate');
    set(next);
  });

  el.setValue = (v) => { value = roundTo(clamp(v, min, max), step); paint(); };
  el.resetValue = reset;
  el.getValue = () => value;
  el.paint = paint;

  paint();
  return el;
}
