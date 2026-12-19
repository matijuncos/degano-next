import { describe, expect, it } from 'vitest';
import { money, moneyFull } from './charts';

describe('money con negativos (Rentabilidad puede dar en rojo)', () => {
  it('abrevia igual que los positivos, con el signo adelante', () => {
    expect(money(-3_500_000)).toBe('-' + money(3_500_000));
    expect(money(-3_500_000).startsWith('-$')).toBe(true);
    expect(money(-120_000)).toBe('-' + money(120_000));
  });
  it('el monto completo también lleva el signo adelante', () => {
    expect(moneyFull(-3_500_000)).toBe('-' + moneyFull(3_500_000));
  });
  it('los positivos no cambian', () => {
    expect(money(3_500_000)).toBe('$3,5 M');
    expect(money(0)).toBe('$0');
  });
});
