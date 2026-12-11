/**
 * How many times longer than on a developer's computer a timed test may take. The GitHub
 * workflow sets PLAINNIB_TIME_SCALE, since its shared machines are slower; unset, it is 1.
 */
export const TIME_SCALE = Math.max(1, Number(process.env['PLAINNIB_TIME_SCALE']) || 1);

/** A time limit in milliseconds (or seconds), stretched by TIME_SCALE. */
export function within(limit: number): number {
  return limit * TIME_SCALE;
}
