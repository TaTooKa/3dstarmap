export type AutoQualityTier = 'ultra' | 'high' | 'medium' | 'low';
export type AutoQualityChangeReason =
  | 'startup'
  | 'low-fps'
  | 'recovery'
  | 'slow-frames';

const QUALITY_TIERS: AutoQualityTier[] = [
  'ultra',
  'high',
  'medium',
  'low',
];
const FRAME_WINDOW_MS = 5000;
const EVALUATION_INTERVAL_MS = 1000;
const STARTUP_WARMUP_MS = 2000;
const TIER_SETTLE_MS = 2000;
const SLOW_FRAME_MS = 40;
const SLOW_FRAME_RATIO_LIMIT = 0.1;
const RECOVERY_FPS_THRESHOLD = 50;
const POOR_EVALUATIONS_TO_DOWNGRADE = 2;
const HEALTHY_EVALUATIONS_TO_UPGRADE = 8;
const FRAME_SAMPLE_CAPACITY = 2048;

interface AutoQualityCallbacks {
  onTierChanged: (
    tier: AutoQualityTier,
    fps: number | null,
    reason: AutoQualityChangeReason
  ) => void;
  onTargetUnmet: (tier: AutoQualityTier, fps: number) => void;
}

export class AutoQualityMonitor {
  private readonly callbacks: AutoQualityCallbacks;
  private readonly frameTimestamps = new Float64Array(FRAME_SAMPLE_CAPACITY);
  private readonly frameIntervals = new Float32Array(FRAME_SAMPLE_CAPACITY);
  private enabled = false;
  private currentTierIndex = 0;
  private sampleCount = 0;
  private nextSampleIndex = 0;
  private lastFrameTimestamp: number | null = null;
  private firstSampleTimestamp: number | null = null;
  private lastEvaluationTimestamp = 0;
  private ignoreSamplesUntil = 0;
  private poorEvaluationCount = 0;
  private healthyEvaluationCount = 0;
  private targetUnmetReported = false;

  constructor(callbacks: AutoQualityCallbacks) {
    this.callbacks = callbacks;
  }

  public setEnabled(enabled: boolean, timestamp = performance.now()): void {
    if (this.enabled === enabled) return;

    this.enabled = enabled;
    this.currentTierIndex = 0;
    this.targetUnmetReported = false;
    this.resetSamples(timestamp, enabled ? STARTUP_WARMUP_MS : 0);
    if (enabled) {
      this.callbacks.onTierChanged('ultra', null, 'startup');
    }
  }

  public recordFrame(timestamp: number, pageVisible: boolean): void {
    if (!this.enabled) return;
    if (!pageVisible) {
      this.resetSamples(timestamp, STARTUP_WARMUP_MS);
      return;
    }

    if (this.lastFrameTimestamp === null) {
      this.lastFrameTimestamp = timestamp;
      return;
    }

    const interval = timestamp - this.lastFrameTimestamp;
    this.lastFrameTimestamp = timestamp;
    if (!Number.isFinite(interval) || interval <= 0) return;
    if (interval > 1000) {
      this.resetSamples(timestamp, STARTUP_WARMUP_MS);
      this.lastFrameTimestamp = timestamp;
      return;
    }
    if (timestamp < this.ignoreSamplesUntil) return;

    if (this.firstSampleTimestamp === null) {
      this.firstSampleTimestamp = timestamp;
    }
    this.frameTimestamps[this.nextSampleIndex] = timestamp;
    this.frameIntervals[this.nextSampleIndex] = interval;
    this.nextSampleIndex =
      (this.nextSampleIndex + 1) % FRAME_SAMPLE_CAPACITY;
    this.sampleCount = Math.min(
      this.sampleCount + 1,
      FRAME_SAMPLE_CAPACITY
    );

    if (
      timestamp - this.firstSampleTimestamp < FRAME_WINDOW_MS ||
      timestamp - this.lastEvaluationTimestamp < EVALUATION_INTERVAL_MS
    ) {
      return;
    }

    this.evaluate(timestamp);
  }

  private evaluate(timestamp: number): void {
    this.lastEvaluationTimestamp = timestamp;
    const windowStart = timestamp - FRAME_WINDOW_MS;
    let frameCount = 0;
    let slowFrameCount = 0;
    let intervalTotal = 0;

    for (let offset = 0; offset < this.sampleCount; offset++) {
      const index =
        (this.nextSampleIndex - 1 - offset + FRAME_SAMPLE_CAPACITY) %
        FRAME_SAMPLE_CAPACITY;
      const sampleTimestamp = this.frameTimestamps[index];
      if (sampleTimestamp < windowStart) break;

      const interval = this.frameIntervals[index];
      frameCount++;
      intervalTotal += interval;
      if (interval > SLOW_FRAME_MS) slowFrameCount++;
    }

    if (frameCount === 0 || intervalTotal <= 0) return;

    const fps = (frameCount * 1000) / intervalTotal;
    const slowFrameRatio = slowFrameCount / frameCount;
    const performanceBelowTarget =
      fps < 30 || slowFrameRatio > SLOW_FRAME_RATIO_LIMIT;
    this.poorEvaluationCount = performanceBelowTarget
      ? this.poorEvaluationCount + 1
      : 0;
    const performanceReadyToRecover =
      fps >= RECOVERY_FPS_THRESHOLD &&
      slowFrameRatio <= SLOW_FRAME_RATIO_LIMIT;
    this.healthyEvaluationCount =
      !performanceBelowTarget &&
      this.currentTierIndex > 0 &&
      performanceReadyToRecover
        ? this.healthyEvaluationCount + 1
        : 0;

    if (this.poorEvaluationCount >= POOR_EVALUATIONS_TO_DOWNGRADE) {
      this.poorEvaluationCount = 0;
      const nextTierIndex = this.currentTierIndex + 1;
      if (nextTierIndex >= QUALITY_TIERS.length) {
        if (!this.targetUnmetReported) {
          this.targetUnmetReported = true;
          this.callbacks.onTargetUnmet(
            QUALITY_TIERS[this.currentTierIndex],
            fps
          );
        }
        return;
      }

      this.currentTierIndex = nextTierIndex;
      this.resetSamples(timestamp, TIER_SETTLE_MS);
      this.callbacks.onTierChanged(
        QUALITY_TIERS[nextTierIndex],
        fps,
        fps < 30 ? 'low-fps' : 'slow-frames'
      );
      return;
    }

    if (
      this.currentTierIndex === 0 ||
      this.healthyEvaluationCount < HEALTHY_EVALUATIONS_TO_UPGRADE
    ) {
      return;
    }

    this.currentTierIndex--;
    this.targetUnmetReported = false;
    this.resetSamples(timestamp, TIER_SETTLE_MS);
    this.callbacks.onTierChanged(
      QUALITY_TIERS[this.currentTierIndex],
      fps,
      'recovery'
    );
  }

  private resetSamples(timestamp: number, warmupMs: number): void {
    this.sampleCount = 0;
    this.nextSampleIndex = 0;
    this.lastFrameTimestamp = null;
    this.firstSampleTimestamp = null;
    this.lastEvaluationTimestamp = timestamp;
    this.ignoreSamplesUntil = timestamp + warmupMs;
    this.poorEvaluationCount = 0;
    this.healthyEvaluationCount = 0;
  }
}
