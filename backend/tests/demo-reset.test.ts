import { describe, expect, it } from 'vitest';
import { lastResetMoment } from '../src/services/demo.service.js';

describe('demo reset time (03:00 Malaysia time = 19:00 UTC)', () => {
  it('is today 03:00 MYT once that has passed', () => {
    expect(lastResetMoment(new Date('2026-12-08T20:30:00Z')).toISOString()).toBe('2026-12-08T19:00:00.000Z');
  });
  it('is the previous 03:00 MYT before it', () => {
    expect(lastResetMoment(new Date('2026-12-08T18:59:00Z')).toISOString()).toBe('2026-12-07T19:00:00.000Z');
    expect(lastResetMoment(new Date('2026-12-08T01:00:00Z')).toISOString()).toBe('2026-12-07T19:00:00.000Z');
  });
  it('crosses month ends', () => {
    expect(lastResetMoment(new Date('2027-01-01T05:00:00Z')).toISOString()).toBe('2026-12-31T19:00:00.000Z');
  });
});
