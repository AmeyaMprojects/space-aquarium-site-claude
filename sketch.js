'use strict';
/* =====================================================================
   ORRERY — p5 sketch: buffers, render loop and the interface
   ===================================================================== */

const State = { paused: false, fps: 60, frame: 0, fade: .8 };
const RENDER_MAX = 1440;            // cap internal width; CSS scales both layers to the window
const FADE = new Uint8Array(256);
for (let v = 0; v < 256; v++) FADE[v] = (v * State.fade) | 0;
const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
const applyMotion = () => { Sp.motion = reduceMQ.matches ? .45 : 1; };
applyMotion(); reduceMQ.addEventListener?.('change', applyMotion);

function fadeBuffer() {
  const P = Sp.pix, n = P.length;
  for (let k = 0; k < n; k += 4) { P[k] = FADE[P[k]]; P[k + 1] = FADE[P[k + 1]]; P[k + 2] = FADE[P[k + 2]]; }
}

function resize(p, first) {
  const oW = Sp.W, oH = Sp.H, dpr = Math.min(1.5, devicePixelRatio || 1);
  const k = Math.min(dpr, RENDER_MAX / innerWidth, 1100 / innerHeight * dpr);
  Sp.W = Math.max(2, Math.round(innerWidth * k)); Sp.H = Math.max(2, Math.round(innerHeight * k));
  Sp.S = clamp(Math.min(Sp.W, Sp.H * 1.25) / 1100, .55, 1.3);
  Sp.detail = Sp.W * Sp.H > 9e5 ? 1 : .85;
  p.resizeCanvas(Sp.W, Sp.H, true);
  p.background(0); p.loadPixels(); Sp.pix = p.pixels;
  Gas.build(document.getElementById('gas'));
  makeStars();
  if (first) { Space.reset(); for (let i = 0; i < 90; i++) { Sp.T += 1 / 60; Gas.step(1 / 60); } }
  else {
    const kx = Sp.W / oW, ky = Sp.H / oH, h = Sp.hole;
    for (const L of [Sp.bodies, Sp.young]) for (const b of L) { b.x *= kx; b.y *= ky; if (b.moons) for (const m of b.moons) m.tn = 0; }
    h.x *= kx; h.y *= ky; h.tx *= kx; h.ty *= ky;
  }
}

/* ============================== p5 ================================= */
new p5(p => {
  p.setup = () => {
    p.pixelDensity(1);
    const c = p.createCanvas(4, 4); c.parent('stage');
    c.elt.setAttribute('aria-hidden', 'true');
    resize(p, true);
    Sound.init(p);
    UI.init(p);
  };

  p.draw = () => {
    const fdt = Math.min(1 / 30, (p.deltaTime || 16.7) / 1000);
    State.fps += (1 / Math.max(fdt, 1e-3) - State.fps) * .05;
    State.frame++;
    if (!State.paused) {
      Sp.T += fdt;
      Space.step(fdt);
      fadeBuffer();
      Space.draw(fdt);
      p.updatePixels();
    }
    Sound.update(State.paused);
    UI.frame();
  };

  let rt;
  p.windowResized = () => { clearTimeout(rt); rt = setTimeout(() => resize(p, false), 160); };
});

/* =============================== UI ================================= */
const UI = (() => {
  const $ = s => document.querySelector(s);
  let p5i, stage, handle, readout, drag = null, lastMove = 0;

  const toCanvas = e => [e.clientX / innerWidth * Sp.W, e.clientY / innerHeight * Sp.H];
  const grabR = () => Math.max(Sp.hole.rs * 6.2, 44 * Sp.W / innerWidth);   // the whole glowing disk is a handle
  const overHole = (x, y) => hyp(x - Sp.hole.x, y - Sp.hole.y) < grabR();

  function togglePause() {
    State.paused = !State.paused;
    const b = $('#pause'); b.textContent = State.paused ? 'Resume' : 'Pause'; b.setAttribute('aria-pressed', State.paused);
  }
  async function toggleSound() {
    const on = await Sound.toggle(), b = $('#sound');
    b.setAttribute('aria-pressed', on); b.textContent = on ? 'Sound on' : 'Sound';
  }
  function reset() { Space.reset(); Sp.pix.fill(0); for (let k = 3; k < Sp.pix.length; k += 4) Sp.pix[k] = 255; }
  function newWorld() {
    const h = Sp.hole;
    for (let t = 0; t < 30; t++) {
      const x = Sp.W * (.12 + .76 * Math.random()), y = Sp.H * (.18 + .64 * Math.random());
      if (hyp(x - h.x, y - h.y) > Math.min(Sp.W, Sp.H) * .25 && Space.seed(x, y)) return;
    }
  }
  function moveHole(dx, dy) {
    const h = Sp.hole, m = 20 * Sp.S;
    h.tx = clamp(h.tx + dx, m, Sp.W - m); h.ty = clamp(h.ty + dy, m, Sp.H - m);
  }

  return {
    init(p) {
      p5i = p; stage = $('#stage'); handle = $('#holeHandle'); readout = $('#readout');

      addEventListener('pointermove', e => {
        const [x, y] = toCanvas(e), now = performance.now(), P = Sp.ptr, dt = Math.max(8, now - lastMove) / 1000;
        const overUI = e.target !== stage && !stage.contains(e.target);
        if (P.in && !overUI) {                                    // a gentle wind, smoothed
          P.vx += ((x - P.x) / dt - P.vx) * .35; P.vy += ((y - P.y) / dt - P.vy) * .35;
        } else { P.vx = P.vy = 0; }
        P.x = x; P.y = y; P.in = !overUI; lastMove = now;
        if (drag && e.pointerId === drag) { Sp.hole.tx = x; Sp.hole.ty = y; }
        if (!drag) stage.style.cursor = !overUI && overHole(x, y) ? 'grab' : '';
      });
      document.addEventListener('pointerleave', () => { Sp.ptr.in = false; });
      stage.addEventListener('pointerdown', e => {
        const [x, y] = toCanvas(e);
        Sp.ptr.x = x; Sp.ptr.y = y; Sp.ptr.vx = Sp.ptr.vy = 0;
        if (overHole(x, y)) {
          drag = e.pointerId; Sp.hole.grab = true; stage.setPointerCapture(e.pointerId);
          stage.style.cursor = 'grabbing'; document.body.classList.add('dragging');
          Sound.cue({ t: 'grab', x });
          return;
        }
        const w = Space.worldAt(x, y);
        if (w) { if (w.addMoon()) Sound.cue({ t: 'moonAdd', x }); return; }
        Space.seed(x, y);
      });
      const release = e => {
        if (drag !== e.pointerId) return;
        drag = null; Sp.hole.grab = false; stage.style.cursor = ''; document.body.classList.remove('dragging');
      };
      stage.addEventListener('pointerup', release);
      stage.addEventListener('pointercancel', release);

      $('#pause').addEventListener('click', togglePause);
      $('#sound').addEventListener('click', toggleSound);
      $('#reset').addEventListener('click', reset);
      $('#seed').addEventListener('click', newWorld);

      // the interface steps back after a quiet spell; a click, tap or key brings it back.
      // controls keep their pointer events while faded, so a first tap on one both wakes and presses it.
      const IDLE_MS = 5000;
      let idleTimer = 0;
      const goIdle = () => {
        const busy = drag !== null || (document.activeElement && document.activeElement !== document.body && document.activeElement.matches(':focus-visible'));
        if (busy) { idleTimer = setTimeout(goIdle, IDLE_MS); return; }
        document.body.classList.add('idle');
      };
      const wake = () => {
        document.body.classList.remove('idle');
        clearTimeout(idleTimer); idleTimer = setTimeout(goIdle, IDLE_MS);
      };
      ['pointerdown', 'keydown'].forEach(t => addEventListener(t, wake, { passive: true, capture: true }));
      wake();

      addEventListener('keydown', e => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const k = e.key.toLowerCase(), st = (e.shiftKey ? 90 : 26) * Sp.S;
        const onButton = e.target.tagName === 'BUTTON' && e.target !== handle;
        if (k === ' ' && !onButton) { e.preventDefault(); togglePause(); }
        else if (k === 'm') toggleSound();
        else if (k === 'r') reset();
        else if (k === 'n') newWorld();
        else if (k === 'arrowleft') { e.preventDefault(); moveHole(-st, 0); }
        else if (k === 'arrowright') { e.preventDefault(); moveHole(st, 0); }
        else if (k === 'arrowup') { e.preventDefault(); moveHole(0, -st); }
        else if (k === 'arrowdown') { e.preventDefault(); moveHole(0, st); }
      });
    },
    frame() {
      const h = Sp.hole, d = grabR() * 2 * innerWidth / Sp.W;
      handle.style.width = handle.style.height = d.toFixed(1) + 'px';
      handle.style.transform = `translate(${(h.x / Sp.W * innerWidth - d / 2).toFixed(1)}px,${(h.y / Sp.H * innerHeight - d / 2).toFixed(1)}px)`;
      if (State.frame % 30 === 0) {
        const n = Sp.bodies.length, c = Sp.count;
        readout.textContent = `${n} world${n === 1 ? '' : 's'} · ${Sp.young.length} young star${Sp.young.length === 1 ? '' : 's'} · ${c.swallowed} swallowed`;
        document.body.dataset.fps = State.fps.toFixed(0);
      }
    }
  };
})();
