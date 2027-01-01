/**
 * Opt-in procedural Web Audio spatial soundscape.
 * Generates wind scaled by altitude & windSpeed, shoreline water lapping,
 * rain hiss, and biome-matched footstep foley with zero audio file downloads.
 */

function createNoiseBuffer(ctx, seconds = 2) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    // Soft pink-ish tilt for natural wind/water texture.
    last = (last + 0.04 * white) / 1.04;
    data[i] = last * 2.8;
  }
  return buf;
}

export class AmbientAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.stepAccum = 0;
    this.nodes = null;
  }

  async toggle() {
    if (!this.ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      const master = this.ctx.createGain();
      master.gain.value = 0;
      master.connect(this.ctx.destination);

      const noiseBuf = createNoiseBuffer(this.ctx, 3);

      const makeLoop = (type, freq, q) => {
        const src = this.ctx.createBufferSource();
        src.buffer = noiseBuf;
        src.loop = true;
        const filter = this.ctx.createBiquadFilter();
        filter.type = type;
        filter.frequency.value = freq;
        filter.Q.value = q;
        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        src.connect(filter);
        filter.connect(gain);
        gain.connect(master);
        src.start();
        return { src, filter, gain };
      };

      const wind = makeLoop('bandpass', 420, 0.9);
      const water = makeLoop('lowpass', 260, 0.6);
      const rain = makeLoop('highpass', 1800, 0.4);
      this.nodes = { master, wind, water, rain };
    }

    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.enabled = !this.enabled;
    this.nodes.master.gain.setTargetAtTime(this.enabled ? 0.35 : 0.0, this.ctx.currentTime, 0.18);
    return this.enabled;
  }

  update({ dt, altitude = 10, windSpeed = 1.0, waterDist = 20, rainAmount = 0, moving = false, biome = 'meadow' }) {
    if (!this.enabled || !this.nodes || !this.ctx) return;
    const t = this.ctx.currentTime;
    const altBoost = Math.max(0, Math.min(1, altitude / 60));
    const wGain = Math.min(0.45, (0.04 + windSpeed * 0.1) * (0.65 + 0.85 * altBoost));
    const wFreq = 260 + windSpeed * 280 + altBoost * 420;
    this.nodes.wind.gain.gain.setTargetAtTime(wGain, t, 0.25);
    this.nodes.wind.filter.frequency.setTargetAtTime(wFreq, t, 0.25);

    const shore = Math.max(0, 1 - waterDist / 34);
    const waveMod = 0.72 + 0.28 * Math.sin(t * 0.85);
    this.nodes.water.gain.gain.setTargetAtTime(shore * shore * 0.28 * waveMod, t, 0.2);

    this.nodes.rain.gain.gain.setTargetAtTime(Math.min(0.28, rainAmount * 0.24), t, 0.25);

    if (moving) {
      this.stepAccum += dt;
      if (this.stepAccum > 0.46) {
        this.stepAccum = 0;
        this.playFootstep(biome);
      }
    } else {
      this.stepAccum = 0.32;
    }
  }

  playFootstep(biome) {
    if (!this.ctx || !this.nodes) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const baseFreq =
      biome === 'cliff' || biome === 'alpine-cliff' ? 145 : biome === 'snow' ? 210 : biome === 'shore' ? 115 : 88;
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq + Math.random() * 22, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.08);
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(g);
    g.connect(this.nodes.master);
    osc.start(t);
    osc.stop(t + 0.1);
  }

  dispose() {
    if (this.nodes) {
      for (const ch of [this.nodes.wind, this.nodes.water, this.nodes.rain]) {
        try { ch.src.stop(); } catch {}
      }
    }
    this.ctx?.close?.();
    this.ctx = null;
    this.nodes = null;
    this.enabled = false;
  }
}
