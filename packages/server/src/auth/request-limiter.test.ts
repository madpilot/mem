import { describe, expect, it } from 'vitest';
import { RequestLimiter } from './request-limiter.js';

describe('RequestLimiter', () => {
  const now = new Date();
  const subject = () => new RequestLimiter(1, () => now);

  describe('once a key passes the limit', () => {
    it('asks it to wait out the minute', () => {
      const limiter = subject();
      limiter.hit('client');

      expect(limiter.hit('client')).toBe(60);
    });
  });

  describe('when more clients arrive than it tracks', () => {
    it('forgets the oldest, keeping memory bounded', () => {
      const limiter = subject();
      limiter.hit('first');
      for (let client = 0; client < 10_000; client += 1) {
        limiter.hit(`client-${String(client)}`);
      }

      expect(limiter.hit('first')).toBe(0);
    });
  });
});
