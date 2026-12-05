# Orrery — a deep-space aquarium

A generative space scene in p5.js: a breathing nebula, drifting ringed worlds with moons, and a black hole you can drag through it all.

- **Nebula** — thousands of tracer particles ride a divergence-free flow field and deposit violet, teal and rose gas into a soft low-resolution field. Stars ignite where the gas is densest. Moving the mouse stirs it like a gentle wind.
- **Worlds** — planets drawn as R2 point clouds lit from the black hole's side, with dust rings on tilted ellipses and moons that leave glowing trails. Click empty space to seed a world; its dust spirals in and gravity bends its path around the others. Click a world to give it another moon.
- **Black hole** — drag it (or use the arrow keys). It has a spiralling accretion disk with the far side lensed over its shadow, it bends the starfield and the gas behind it, and it pulls worlds, gas and young stars in. Anything that crosses the horizon is stretched, swallowed and flashes out; new worlds drift in from the edges.
- **Sound** — p5.sound, off until you press Sound (or M): an E minor pentatonic through reverb over a low drone that breathes with the nebula and tightens when something nears the hole.

Keys: drag or arrows (Shift for bigger steps) move the hole · N new world · Space pause · R reset · M sound.

Run locally: `python3 -m http.server 8433` and open http://127.0.0.1:8433/.

Built with Claude Code.
