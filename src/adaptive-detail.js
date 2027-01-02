/**
 * Adaptive dynamic detail controller.
 * Scales resolution, terrain LOD radius, chunk view distance, instanced foliage density,
 * shadow distance, and post-processing quality dynamically from measured frame times.
 */

import { AdaptiveResolution, QUALITY_PROFILES } from './render-quality.js';

export const DETAIL_PRESETS = Object.freeze({
  performance: Object.freeze({
    profile: 'performance',
    targetFrameMs: 16.7,
    viewRadius: 3,
    lodScale: 0.72,
    propDensity: 0.45,
    propDistance: 95,
    shadowDistance: 75,
    shadowSize: 1024,
    bloomEnabled: false,
    detailFloor: 0.35,
    detailCeil: 0.65,
  }),
  balanced: Object.freeze({
    profile: 'balanced',
    targetFrameMs: 16.7,
    viewRadius: 4,
    lodScale: 1.0,
    propDensity: 0.78,
    propDistance: 175,
    shadowDistance: 115,
    shadowSize: 2048,
    bloomEnabled: true,
    detailFloor: 0.45,
    detailCeil: 0.9,
  }),
  ultra: Object.freeze({
    profile: 'ultra',
    targetFrameMs: 16.7,
    viewRadius: 5,
    lodScale: 1.35,
    propDensity: 1.0,
    propDistance: 245,
    shadowDistance: 165,
    shadowSize: 2048,
    bloomEnabled: true,
    detailFloor: 0.65,
    detailCeil: 1.0,
  }),
  adaptive: Object.freeze({
    profile: 'ultra',
    targetFrameMs: 16.7,
    viewRadius: 5,
    lodScale: 1.15,
    propDensity: 0.9,
    propDistance: 225,
    shadowDistance: 140,
    shadowSize: 2048,
    bloomEnabled: true,
    detailFloor: 0.32,
    detailCeil: 1.0,
  }),
});

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Browser hints only seed the initial workload. Subsequent decisions use measured cost.
export function deviceBudget({
  deviceMemory,
  hardwareConcurrency,
  software = false,
} = {}) {
  const low = software || deviceMemory <= 2 || hardwareConcurrency <= 2;
  const medium = deviceMemory <= 4 || hardwareConcurrency <= 4;
  return {
    detail: low ? 0.4 : medium ? 0.65 : 0.85,
    scale: low ? 0.6 : medium ? 0.8 : 1,
    terrainMiB: low ? 2 : medium ? 4 : 6,
    builds: low ? 1 : medium ? 2 : 4,
  };
}

export class AdaptiveDetailController {
  constructor(mode = 'adaptive', { targetFps = 60 } = {}) {
    if (!DETAIL_PRESETS[mode]) throw new Error(`Unknown detail mode: ${mode}`);
    this.mode = mode;
    this.auto = mode === 'adaptive';
    this.targetFrameMs = 1000 / Math.max(15, targetFps);
    this.resolution = new AdaptiveResolution(
      DETAIL_PRESETS[mode].profile,
      this.targetFrameMs,
    );
    this.preset = DETAIL_PRESETS[mode];
    this.detailFactor =
      mode === 'performance' ? 0.52 : mode === 'balanced' ? 0.8 : 1.0;
    this.samples = [];
    this.cooldown = 0;
    this.adjustments = 0;
    this.lastAction = 'steady';
    this.device = null;
  }

  configureDevice(hints) {
    this.device = deviceBudget(hints);
    if (this.auto) {
      this.resetFeedback();
      this.detailFactor = this.device.detail;
      this.resolution.scale = this.device.scale;
      this.lastAction = 'device';
    }
    return this.device;
  }

  setMode(mode) {
    if (!DETAIL_PRESETS[mode]) throw new Error(`Unknown detail mode: ${mode}`);
    this.mode = mode;
    this.auto = mode === 'adaptive';
    this.preset = DETAIL_PRESETS[mode];
    this.resolution = new AdaptiveResolution(
      this.preset.profile,
      this.targetFrameMs,
    );
    this.detailFactor =
      mode === 'performance' ? 0.52 : mode === 'balanced' ? 0.8 : 1.0;
    this.samples = [];
    this.cooldown = 0;
    if (this.auto && this.device) {
      this.detailFactor = this.device.detail;
      this.resolution.scale = this.device.scale;
    }
    this.lastAction = `mode:${mode}`;
  }

  resetFeedback() {
    this.resolution.resetFeedback();
    this.samples.length = 0;
    this.cooldown = 0;
  }

  /**
   * Feed measured frame time (ms). Returns true when any resolution or detail tier changed.
   */
  update(frameMs) {
    if (!this.auto) return false;
    if (this.resolution.lockedHeight) {
      this.resetFeedback();
      return false;
    }
    if (!Number.isFinite(frameMs) || frameMs <= 0) return false;
    const resChanged = this.resolution.update(frameMs);

    this.samples.push(frameMs);
    if (this.samples.length > 30) this.samples.shift();
    if (this.cooldown > 0) {
      this.cooldown--;
      return resChanged;
    }
    if (this.samples.length < 20) return resChanged;

    const sorted = [...this.samples].sort((a, b) => a - b);
    const p90 = sorted[Math.floor((sorted.length - 1) * 0.9)];
    const prev = this.detailFactor;

    if (p90 > this.targetFrameMs * 1.18) {
      // Sustained miss: shed geometry/foliage detail faster than recovering it.
      const step = p90 > this.targetFrameMs * 1.8 ? 0.14 : 0.08;
      this.detailFactor = clamp(
        this.detailFactor - step,
        this.preset.detailFloor,
        this.preset.detailCeil,
      );
      this.samples = [];
      this.cooldown = 6;
      this.lastAction = this.detailFactor < prev ? 'reduced' : 'at-floor';
    } else if (p90 < this.targetFrameMs * 0.72) {
      this.detailFactor = clamp(
        this.detailFactor + 0.04,
        this.preset.detailFloor,
        this.preset.detailCeil,
      );
      this.samples = [];
      this.cooldown = 12;
      this.lastAction = this.detailFactor > prev ? 'raised' : 'at-ceiling';
    } else {
      this.lastAction = 'steady';
    }

    const detailChanged = Math.abs(this.detailFactor - prev) > 1e-4;
    if (detailChanged) this.adjustments++;
    return resChanged || detailChanged;
  }

  /**
   * Returns current effective world/renderer settings derived from mode + detailFactor.
   */
  settings() {
    const p = this.preset;
    const f = this.auto ? this.detailFactor : 1.0;
    const viewRadius = this.auto
      ? Math.max(
          2,
          Math.round(2 + (p.viewRadius - 2) * clamp((f - 0.15) / 0.85, 0, 1)),
        )
      : p.viewRadius;

    return {
      mode: this.mode,
      auto: this.auto,
      detailFactor: Number(this.detailFactor.toFixed(2)),
      resolutionScale: Number(this.resolution.scale.toFixed(2)),
      maxOutput: `${QUALITY_PROFILES[p.profile].maxWidth}×${QUALITY_PROFILES[p.profile].maxHeight}`,
      viewRadius,
      lodScale: Number((p.lodScale * (0.52 + 0.48 * f)).toFixed(2)),
      propDensity: Number((p.propDensity * (0.28 + 0.72 * f)).toFixed(2)),
      propDistance: Math.round(p.propDistance * (0.55 + 0.45 * f)),
      shadowDistance: Math.round(p.shadowDistance * (0.55 + 0.45 * f)),
      shadowSize: this.auto && f < 0.45 ? 1024 : p.shadowSize,
      screenSpaceEnabled: this.auto ? f >= 0.7 : this.mode !== 'performance',
      bloomEnabled: this.auto ? f >= 0.42 : p.bloomEnabled,
      lastAction: this.lastAction,
      adjustments: this.adjustments,
    };
  }
}
