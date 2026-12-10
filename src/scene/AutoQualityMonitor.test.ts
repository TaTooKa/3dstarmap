import { describe, expect, it, vi } from 'vitest';
import { AutoQualityMonitor } from './AutoQualityMonitor';

function feedFrames(
  monitor: AutoQualityMonitor,
  fps: number,
  from: number,
  to: number,
  pageVisible = true
): void {
  const interval = 1000 / fps;
  for (let timestamp = from; timestamp <= to; timestamp += interval) {
    monitor.recordFrame(timestamp, pageVisible);
  }
}

describe('AutoQualityMonitor', () => {
  it('keeps Ultra when the frame rate meets the 30 FPS target', () => {
    const onTierChanged = vi.fn();
    const onTargetUnmet = vi.fn();
    const monitor = new AutoQualityMonitor({ onTierChanged, onTargetUnmet });

    monitor.setEnabled(true, 0);
    feedFrames(monitor, 30, 0, 12000);

    expect(onTierChanged.mock.calls).toEqual([
      ['ultra', null, 'startup'],
    ]);
    expect(onTargetUnmet).not.toHaveBeenCalled();
  });

  it('steps down one tier at a time after sustained low frame rates', () => {
    const onTierChanged = vi.fn();
    const onTargetUnmet = vi.fn();
    const monitor = new AutoQualityMonitor({ onTierChanged, onTargetUnmet });

    monitor.setEnabled(true, 0);
    feedFrames(monitor, 20, 0, 36000);

    expect(onTierChanged.mock.calls.map(([tier]) => tier)).toEqual([
      'ultra',
      'high',
      'medium',
      'low',
    ]);
    expect(onTargetUnmet).toHaveBeenCalledTimes(1);
    expect(onTargetUnmet).toHaveBeenCalledWith('low', 20);
  });

  it('recovers one tier after sustained 50 FPS and does not recover below 50 FPS', () => {
    const onTierChanged = vi.fn();
    const onTargetUnmet = vi.fn();
    const monitor = new AutoQualityMonitor({ onTierChanged, onTargetUnmet });

    monitor.setEnabled(true, 0);
    feedFrames(monitor, 20, 0, 18000);
    expect(onTierChanged.mock.calls.at(-1)?.[0]).toBe('medium');

    feedFrames(monitor, 49, 18000, 38000);
    expect(
      onTierChanged.mock.calls.filter(([, , reason]) => reason === 'recovery')
    ).toHaveLength(0);

    feedFrames(monitor, 50, 38000, 53000);
    const recoveryCalls = onTierChanged.mock.calls.filter(
      ([, , reason]) => reason === 'recovery'
    );
    expect(recoveryCalls).toHaveLength(1);
    expect(recoveryCalls[0]?.[0]).toBe('high');
  });

  it('does not adapt while disabled', () => {
    const onTierChanged = vi.fn();
    const onTargetUnmet = vi.fn();
    const monitor = new AutoQualityMonitor({ onTierChanged, onTargetUnmet });

    monitor.setEnabled(true, 0);
    monitor.setEnabled(false, 0);
    feedFrames(monitor, 15, 0, 12000);

    expect(onTierChanged.mock.calls).toEqual([
      ['ultra', null, 'startup'],
    ]);
    expect(onTargetUnmet).not.toHaveBeenCalled();
  });

  it('steps down for repeated slow frames even when average FPS is above 30', () => {
    const onTierChanged = vi.fn();
    const onTargetUnmet = vi.fn();
    const monitor = new AutoQualityMonitor({ onTierChanged, onTargetUnmet });

    monitor.setEnabled(true, 0);
    let timestamp = 0;
    let frame = 0;
    while (timestamp <= 12000) {
      monitor.recordFrame(timestamp, true);
      timestamp += frame++ % 6 === 0 ? 50 : 1000 / 60;
    }

    const downgrade = onTierChanged.mock.calls[1];
    expect(downgrade[0]).toBe('high');
    expect(downgrade[1]).toBeGreaterThan(30);
    expect(downgrade[2]).toBe('slow-frames');
  });

  it('discards hidden-page frame timings before resuming monitoring', () => {
    const onTierChanged = vi.fn();
    const onTargetUnmet = vi.fn();
    const monitor = new AutoQualityMonitor({ onTierChanged, onTargetUnmet });

    monitor.setEnabled(true, 0);
    feedFrames(monitor, 20, 0, 5000);
    feedFrames(monitor, 20, 5000, 10000, false);
    feedFrames(monitor, 20, 10000, 16000);

    expect(onTierChanged.mock.calls).toEqual([
      ['ultra', null, 'startup'],
    ]);
    expect(onTargetUnmet).not.toHaveBeenCalled();
  });
});
