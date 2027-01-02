export const QUALITY_PROFILES = Object.freeze({
  performance: Object.freeze({
    maxWidth: 1920,
    maxHeight: 1080,
    maxDevicePixelRatio: 1.5,
    minScale: 0.65,
    targetFrameMs: 16.7,
  }),
  balanced: Object.freeze({
    maxWidth: 2560,
    maxHeight: 1440,
    maxDevicePixelRatio: 2,
    minScale: 0.5,
    targetFrameMs: 16.7,
  }),
  ultra: Object.freeze({
    maxWidth: 3840,
    maxHeight: 2160,
    maxDevicePixelRatio: 2,
    minScale: 0.5,
    targetFrameMs: 16.7,
  }),
});

// Feed both renderers the same workload signal. A presentation interval can
// include vsync or throttling. Use it only to detect sustained missed refreshes
// when the driver supplies no valid timer, never as a GPU measurement.
export function adaptiveFrameCost(metrics, gpuMs, targetFrameMs = 16.7) {
  const cpu = Number.isFinite(metrics.p95) && metrics.p95 > 0 ? metrics.p95 : 0;
  if (Number.isFinite(gpuMs) && gpuMs > 0) return Math.max(cpu, gpuMs);
  const interval = metrics.frameP95;
  if (!Number.isFinite(interval) || interval <= targetFrameMs * 1.2) return cpu;
  // A short burst can stay in the rolling p95 long after cadence recovers.
  const mean = metrics.fps > 0 ? 1000 / metrics.fps : interval;
  return Math.max(cpu, Math.min(interval, mean));
}

export class AdaptiveResolution {
  constructor(
    profile = 'balanced',
    targetFrameMs = QUALITY_PROFILES[profile]?.targetFrameMs,
  ) {
    if (!Object.hasOwn(QUALITY_PROFILES, profile))
      throw new Error(`Unknown quality profile: ${profile}`);
    this.profile = QUALITY_PROFILES[profile];
    if (!Number.isFinite(targetFrameMs) || targetFrameMs <= 0)
      throw new RangeError('Frame budget must be positive');
    this.targetFrameMs = targetFrameMs;
    this.scale = 1;
    this.resetFeedback();
  }
  resetFeedback() {
    this.samples = 0;
    this.misses = 0;
    this.spare = 0;
    this.recovery = 0;
  }
  get lockedHeight() {
    if (this.profile !== QUALITY_PROFILES.ultra) return 0;
    if (this.native4K) return 2160;
    const height = this.fixedHeight;
    return height === 1080 || height === 1440 || height === 2160 ? height : 0;
  }
  update(frameMs) {
    if (this.lockedHeight) {
      this.resetFeedback();
      return false;
    }
    if (!Number.isFinite(frameMs) || frameMs <= 0) return false;
    // Count every sample without allocating a rolling array. Avoid rebuilding
    // temporal history for a single spike or one short period of headroom.
    if (frameMs > this.targetFrameMs * 1.1) this.misses++;
    if (frameMs < this.targetFrameMs * 0.72) this.spare++;
    if (++this.samples < 30) return false;
    const old = this.scale;
    this.recovery = this.spare >= 27 ? this.recovery + 1 : 0;
    if (this.misses >= 20)
      this.scale = Math.max(
        this.profile.minScale,
        Math.round(old * 100 - 10) / 100,
      );
    else if (this.recovery === 2) {
      this.scale = Math.min(1, Math.round(old * 100 + 5) / 100);
      this.recovery = 0;
    }
    this.samples = this.misses = this.spare = 0;
    return old !== this.scale;
  }
  dimensions(cssWidth, cssHeight, devicePixelRatio = 1) {
    const height = this.lockedHeight;
    if (height) return { width: (height * 16) / 9, height, scale: 1 };
    // Fit first. Scaling an oversized display before capping it can keep the
    // exact same pixel count through several consecutive quality reductions.
    const p = this.profile,
      dpr = Math.max(1, Math.min(devicePixelRatio, p.maxDevicePixelRatio));
    const ratio = Math.min(
      dpr,
      p.maxWidth / Math.max(1, cssWidth),
      p.maxHeight / Math.max(1, cssHeight),
    );
    return {
      width: Math.max(1, Math.round(cssWidth * ratio * this.scale)),
      height: Math.max(1, Math.round(cssHeight * ratio * this.scale)),
      scale: this.scale,
    };
  }
}

// Browser deviceMemory is a coarse system RAM hint, never a VRAM estimate.
export function streamBudget(memoryGiB, software) {
  const constrained = software || (memoryGiB > 0 && memoryGiB <= 4);
  return {
    idleBytes: constrained ? 256 * 1024 : 1024 * 1024,
    geometryBytes: (constrained ? 48 : 96) * 1024 * 1024,
  };
}
