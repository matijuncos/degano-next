// Escala del gráfico de línea: redondea al medio paso de la potencia de 10 más
// cercana. Sin negativos es la misma de siempre (0, mitad, máximo); con
// negativos (Rentabilidad: un mes puede quedar en rojo) el 0 queda visible.
export function lineScale(vals: number[]): { min: number; max: number; ticks: number[] } {
  const hi = Math.max(0, ...vals);
  const lo = Math.min(0, ...vals);
  const span = Math.max(hi, -lo) || 1;
  const half = Math.pow(10, Math.floor(Math.log10(span))) / 2;
  const max = hi > 0 ? Math.ceil(hi / half) * half : lo < 0 ? 0 : 1;
  if (lo >= 0) return { min: 0, max, ticks: [0, max / 2, max] };
  const min = -Math.ceil(-lo / half) * half;
  return { min, max, ticks: max > 0 ? [min, 0, max] : [min, 0] };
}
