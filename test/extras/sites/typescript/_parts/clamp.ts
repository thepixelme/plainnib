export function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

export const unit = clamp(1.5, 0, 1) as number;
