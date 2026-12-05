'use strict';
/* =====================================================================
   ORRERY — sound (p5.sound)
   The world announces what happens through Sp.events; this turns those
   events into notes on an E minor pentatonic, panned to where they
   happened, through a long reverb, over a low drone that breathes with
   the nebula and swells when something nears the black hole.
   ===================================================================== */

const Sound = (() => {
  const SCALE = [0, 3, 5, 7, 10], ROOT = 164.81;   // E3
  let p5i = null, ready = false, on = false, vol = .6;
  let voices = [], vi = 0, reverb, drone = [], noise, noiseEnv, noiseFilt, wind, windFilt;
  const cool = { formed: 0, seed: 0, swallow: 0, star: 0, moon: 0, grab: 0 };

  const note = (deg, oct) => { const i = ((deg % 5) + 5) % 5, o = Math.floor(deg / 5) + oct; return ROOT * 2 ** (o + SCALE[i] / 12); };
  const panOf = x => clamp(x / Sp.W * 2 - 1, -.85, .85);

  function build() {
    reverb = new p5.Reverb();
    reverb.drywet(.6);
    for (let i = 0; i < 12; i++) {
      const o = new p5.Oscillator('sine'); o.amp(0); o.start();
      reverb.process(o, 6, 2.4);
      voices.push({ o, env: new p5.Envelope() });
    }
    for (const f of [ROOT / 2, ROOT / 2 * 1.4983 + .5, ROOT / 4 + .25]) {   // E2, a slightly sharp B2, E1 underneath
      const o = new p5.Oscillator(f, 'sine'); o.amp(0); o.start(); drone.push(o);
    }
    noise = new p5.Noise('pink'); noise.amp(0); noise.start();
    noiseFilt = new p5.BandPass(); noise.disconnect(); noise.connect(noiseFilt); noiseFilt.res(5);
    noiseEnv = new p5.Envelope();
    wind = new p5.Noise('brown'); wind.amp(0); wind.start();             // the solar wind: a low hush
    windFilt = new p5.LowPass(); wind.disconnect(); wind.connect(windFilt); windFilt.freq(380); windFilt.res(1);
    ready = true;
  }

  function play(freq, o) {
    const v = voices[vi++ % voices.length];
    v.o.setType(o.type || 'sine'); v.o.freq(freq); v.o.pan(o.pan || 0);
    v.env.setADSR(o.a ?? .01, o.d ?? .3, o.s ?? 0, o.r ?? .8);
    v.env.setRange(o.vol, 0);
    v.env.play(v.o, o.at || 0, o.hold || 0);
  }

  function handle(e) {
    const pan = panOf(e.x), T = Sp.T;
    switch (e.t) {
      case 'formed': {                                         // a world settles: a slow rising bell, lower for bigger worlds
        if (T < cool.formed) return; cool.formed = T + .5;
        const base = clamp(Math.round(9 - (e.R - 12) / 5), 2, 9) - (e.merge ? 3 : 0);
        for (let k = 0; k < 3; k++) play(note(base + k * 2, 0), { vol: .075 - k * .012, a: .02, d: .8, s: .15, r: 2.6, hold: .2, at: k * .16, pan });
        break;
      }
      case 'seed':
        if (T < cool.seed) return; cool.seed = T + .15;
        for (let k = 0; k < 2; k++) play(note(11 + k * 2, 1), { type: 'triangle', vol: .022, a: .003, d: .08, r: .5, at: k * .07, pan });
        break;
      case 'swallow': {                                        // a low fall and a breath drawn in
        if (T < cool.swallow) return; cool.swallow = T + (e.kind === 'world' ? .25 : .5);
        const s = e.size;
        play(note(e.kind === 'world' ? 0 : 2, -1), { type: 'triangle', vol: .06 + .07 * Math.min(s, 1.5), a: .03, d: 1.2, s: .1, r: 2.8, hold: .2, pan });
        if (e.kind === 'world') play(note(3, -1), { vol: .05, a: .4, d: 1.2, r: 2.5, at: .25, pan });
        noiseFilt.freq(1500); noiseFilt.freq(160, 1.1);
        noise.pan(pan);
        noiseEnv.setADSR(.08, .9, 0, .5); noiseEnv.setRange(.05 + .05 * Math.min(s, 1.5), 0); noiseEnv.play(noise);
        break;
      }
      case 'star':                                             // a star ignites: a high ping and its octave, far away
        if (T < cool.star) return; cool.star = T + .6;
        { const d = 7 + ((Math.random() * 5) | 0);
          play(note(d, 2), { vol: .045, a: .004, d: .5, s: .05, r: 3, pan });
          play(note(d, 3), { vol: .014, a: .004, d: .3, r: 2.2, at: .35, pan }); }
        break;
      case 'moon':                                             // a moon crosses its world's face
        if (T < cool.moon) return; cool.moon = T + .9;
        play(note([3, 5, 7, 8][e.k % 4], 1), { type: 'triangle', vol: .028, a: .015, d: .3, r: 1.4, pan });
        break;
      case 'grab':
        if (T < cool.grab) return; cool.grab = T + .3;
        play(note(0, -1), { vol: .08, a: .01, d: .4, r: 1.2, pan });
        break;
      case 'moonAdd':
        play(note(10, 1), { type: 'triangle', vol: .03, a: .005, d: .2, r: 1, pan });
        play(note(12, 1), { type: 'triangle', vol: .02, a: .005, d: .2, r: 1, at: .1, pan });
        break;
    }
  }

  return {
    get on() { return on; },
    init(p) {
      p5i = p;
      document.addEventListener('visibilitychange', () => { if (ready) p5i.outputVolume(on && !document.hidden ? vol : 0, .3); });
    },
    async toggle() {
      if (!on) {
        await p5i.userStartAudio();
        if (!ready) build();
        on = true; Sp.listen = true;
        p5i.outputVolume(vol, .3);
      } else {
        on = false; Sp.listen = false; Sp.events.length = 0;
        drone.forEach(o => o.amp(0, .6)); wind.amp(0, .6);
      }
      return on;
    },
    cue(e) { if (on && ready) handle(e); },
    update(paused) {
      if (!on || !ready) { Sp.events.length = 0; return; }
      const b = Sp.breath, t = Sp.tension, g = Sp.hole.grab ? 1 : 0;
      const level = paused ? 0 : .03 + .018 * b + .03 * t + .012 * g;
      drone[0].amp(level, 1.2); drone[1].amp(level * .55, 1.2); drone[2].amp(paused ? 0 : level * (.6 + .8 * t), 1.2);
      drone[1].freq(ROOT / 2 * 1.4983 + .5 + t * 1.4, .8);              // tension beats the fifth faster
      wind.amp(paused ? 0 : .02 + .025 * b, 1.5);
      const ev = Sp.events; let n = 0;
      for (const e of ev) { if (n++ > 6) break; handle(e); }
      ev.length = 0;
    }
  };
})();
