import { describe, expect, it } from 'vitest';
import { HybridClock } from './hlc.js';

const NOW = new Date('2026-12-31T00:00:00.000Z');
const STAMP = /^\d{16}-[0-9a-f]{4}-[0-9a-z]{4,32}$/;

describe('HybridClock', () => {
  const clock = () => new HybridClock('server', () => NOW);

  it('issues stamps in the format the API documents', () => {
    expect(clock().tick()).toMatch(STAMP);
  });

  it('orders stamps issued in the same millisecond', () => {
    const subject = clock();

    const first = subject.tick();
    const second = subject.tick();

    expect(second > first).toBe(true);
  });

  describe('when it has seen a stamp from a device whose clock runs ahead', () => {
    it('issues a later stamp', () => {
      const ahead = `${String(NOW.getTime() + 60_000).padStart(16, '0')}-0003-iphone`;

      const stamp = clock().tick([ahead]);

      expect(stamp > ahead).toBe(true);
    });
  });

  describe('when the counter runs out within one millisecond', () => {
    it('moves on to the next millisecond', () => {
      const full = `${String(NOW.getTime()).padStart(16, '0')}-ffff-iphone`;

      const stamp = clock().tick([full]);

      expect(stamp).toBe(`${String(NOW.getTime() + 1).padStart(16, '0')}-0000-server`);
    });
  });
});
