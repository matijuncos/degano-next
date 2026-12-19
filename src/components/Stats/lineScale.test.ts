import { describe, expect, it } from 'vitest';
import { lineScale } from './lineScale';

describe('lineScale', () => {
  it('sin negativos es igual que antes', () => {
    expect(lineScale([0, 7, 12])).toEqual({ min: 0, max: 15, ticks: [0, 7.5, 15] });
    expect(lineScale([3200000])).toEqual({ min: 0, max: 3500000, ticks: [0, 1750000, 3500000] });
  });
  it('todo en 0 no divide por 0', () => {
    expect(lineScale([0, 0])).toEqual({ min: 0, max: 1, ticks: [0, 0.5, 1] });
    expect(lineScale([])).toEqual({ min: 0, max: 1, ticks: [0, 0.5, 1] });
  });
  it('con negativos el 0 queda en la escala', () => {
    const s = lineScale([-300, 1200]);
    expect(s.min).toBeLessThanOrEqual(-300);
    expect(s.max).toBeGreaterThanOrEqual(1200);
    expect(s.ticks).toEqual([s.min, 0, s.max]);
  });
  it('todo negativo', () => {
    const s = lineScale([-300, -50]);
    expect(s.max).toBe(0);
    expect(s.min).toBeLessThanOrEqual(-300);
    expect(s.ticks).toEqual([s.min, 0]);
  });
});
