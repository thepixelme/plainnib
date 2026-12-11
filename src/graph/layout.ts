/*
 * Lays out a graph of pages, at build time, by a force layout of our own. Every dot pushes the
 * others away, each line pulls its two dots towards a set length, and a weak pull holds everything
 * near the middle. The dots move a little at each step, less and less, until they settle.
 *
 * The same pages and links always give the same layout, to the last digit: the dots start at
 * places worked out from each page's address, never at random, and the layout uses only
 * arithmetic and square roots, which JavaScript works out the same way everywhere.
 *
 * A dot is pushed by every other dot, which for n dots is n × n pushes at each step. Dots far away
 * are taken together instead, as one heavier dot at their middle, found in a tree of squares that
 * splits the drawing into quarters, then quarters of those (the Barnes–Hut method). That makes a
 * step about n × log n, so a thousand dots settle in well under a second.
 */

/** Where each dot sits, by its place in the list of keys. */
export interface GraphLayout {
  x: Float64Array;
  y: Float64Array;
}

/** A line's length at rest, which sets the scale of the drawing. */
const LINE_LENGTH = 40;
/** How hard two dots push each other apart: the push falls with their distance. */
const PUSH = LINE_LENGTH * 6;
/** How hard a line pulls, or pushes, its dots towards its length at rest. */
const PULL = 0.5;
/** How hard everything is pulled towards the middle, which keeps pages with no links near the rest. */
const CENTRE = 0.03;
/** How many steps the dots take. */
const STEPS = 300;
/** How much of its speed a dot keeps from one step to the next. */
const KEEP = 0.6;
/** How the steps cool: each moves the dots this much less than the one before. */
const COOL = 0.982;
/** The farthest a dot moves in one step, so nothing flies off. */
const MOST = LINE_LENGTH * 3;
/** Dots this near count as this near, so a push never grows without end. */
const NEAREST = 1;
/** A square of the tree counts as one dot when its side is smaller than this share of its distance. */
const THETA = 0.9;
/** Squares split at most this deep. Dots closer than the smallest square share it, as one heavier dot. */
const DEEPEST = 32;

/**
 * Lays out dots, one for each key, with the lines given as pairs of places in `keys`. Each dot
 * starts at a place worked out from its key, such as a page's address, so the same keys and lines
 * always give the same layout. The middle of the drawing is near 0, 0.
 */
export function layoutGraph(keys: readonly string[], lines: readonly (readonly [number, number])[]): GraphLayout {
  const n = keys.length;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const vx = new Float64Array(n);
  const vy = new Float64Array(n);
  // The dots start spread over a square that grows with their number.
  const side = LINE_LENGTH * Math.sqrt(n) * 1.5;
  keys.forEach((key, i) => {
    const h = hash(key);
    x[i] = (h / 4294967296 - 0.5) * side;
    y[i] = (scramble(h) / 4294967296 - 0.5) * side;
  });
  const degree = new Float64Array(n);
  for (const [a, b] of lines) {
    degree[a] = (degree[a] ?? 0) + 1;
    degree[b] = (degree[b] ?? 0) + 1;
  }
  const tree = new SquareTree();
  let heat = 1;
  for (let step = 0; step < STEPS; step++) {
    tree.build(x, y);
    for (let i = 0; i < n; i++) tree.push(i, x, y, vx, vy, PUSH * heat);
    for (const [a, b] of lines) {
      if (a === b) continue;
      let dx = (x[b] as number) - (x[a] as number);
      let dy = (y[b] as number) - (y[a] as number);
      if (dx === 0 && dy === 0) {
        // Two dots in one place: a nudge worked out from their places in the list sets them apart.
        dx = ((a * 7 + b * 13) % 11) / 11 - 0.45;
        dy = ((a * 5 + b * 3) % 7) / 7 - 0.4;
      }
      const distance = Math.sqrt(dx * dx + dy * dy);
      const da = degree[a] as number;
      const db = degree[b] as number;
      // A line between two busy pages pulls more gently, and the busier page moves less.
      const pull = ((distance - LINE_LENGTH) / distance) * PULL * heat / Math.min(da, db);
      const shareB = da / (da + db);
      vx[b] = (vx[b] as number) - dx * pull * shareB;
      vy[b] = (vy[b] as number) - dy * pull * shareB;
      vx[a] = (vx[a] as number) + dx * pull * (1 - shareB);
      vy[a] = (vy[a] as number) + dy * pull * (1 - shareB);
    }
    for (let i = 0; i < n; i++) {
      let sx = ((vx[i] as number) - (x[i] as number) * CENTRE * heat) * KEEP;
      let sy = ((vy[i] as number) - (y[i] as number) * CENTRE * heat) * KEEP;
      const speed = Math.sqrt(sx * sx + sy * sy);
      if (speed > MOST) {
        sx = (sx / speed) * MOST;
        sy = (sy / speed) * MOST;
      }
      vx[i] = sx;
      vy[i] = sy;
      x[i] = (x[i] as number) + sx;
      y[i] = (y[i] as number) + sy;
    }
    heat *= COOL;
  }
  return { x, y };
}

/** A whole number from 0 to 2³² − 1 worked out from a string (FNV-1a), the same everywhere. */
function hash(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Another number from the same one, whose bits don't follow its, for a dot's second coordinate. */
function scramble(h: number): number {
  let s = h ^ 0x9e3779b9;
  s = Math.imul(s ^ (s >>> 16), 0x85ebca6b);
  s = Math.imul(s ^ (s >>> 13), 0xc2b2ae35);
  return (s ^ (s >>> 16)) >>> 0;
}

/** What a square holds: nothing yet, more than one dot (split into quarters), or many dots in one place. */
const EMPTY = -1;
const SPLIT = -2;
const CROWD = -3;

/**
 * The tree of squares, made again at each step. Each square keeps its middle and half its side,
 * how many dots it holds and the sum of their places, its four quarters, and the one dot it
 * holds, when it holds one. Its arrays are kept from step to step, and grow when a step needs more.
 */
class SquareTree {
  count = 0;
  midX = new Float64Array(256);
  midY = new Float64Array(256);
  half = new Float64Array(256);
  mass = new Float64Array(256);
  sumX = new Float64Array(256);
  sumY = new Float64Array(256);
  quarters = new Int32Array(256 * 4);
  holds = new Int32Array(256);
  /** The squares still to look at, while one dot is pushed. */
  #stack = new Int32Array(256);
  #x: Float64Array = new Float64Array(0);
  #y: Float64Array = new Float64Array(0);

  /** Makes the tree for the dots' places now. */
  build(x: Float64Array, y: Float64Array): void {
    this.#x = x;
    this.#y = y;
    this.count = 0;
    if (x.length === 0) return;
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (let i = 0; i < x.length; i++) {
      const px = x[i] as number;
      const py = y[i] as number;
      if (px < left) left = px;
      if (px > right) right = px;
      if (py < top) top = py;
      if (py > bottom) bottom = py;
    }
    const root = this.#square((left + right) / 2, (top + bottom) / 2, Math.max(right - left, bottom - top) / 2 + 1);
    for (let i = 0; i < x.length; i++) this.#place(root, i, 0);
  }

  /** Adds the push of every other dot to dot `i`'s speed, `strength` at a distance of 1. */
  push(i: number, x: Float64Array, y: Float64Array, vx: Float64Array, vy: Float64Array, strength: number): void {
    if (this.count === 0) return;
    const px = x[i] as number;
    const py = y[i] as number;
    let fx = 0;
    let fy = 0;
    let top = 0;
    this.#stack[top++] = 0;
    while (top > 0) {
      const c = this.#stack[--top] as number;
      const mass = this.mass[c] as number;
      const holds = this.holds[c] as number;
      if (mass === 0 || holds === i) continue;
      const dx = px - (this.sumX[c] as number) / mass;
      const dy = py - (this.sumY[c] as number) / mass;
      const near = dx * dx + dy * dy;
      const side = (this.half[c] as number) * 2;
      if (holds === SPLIT && side * side >= THETA * THETA * near) {
        // Too near to take as one: its quarters are looked at one by one.
        if (top + 4 > this.#stack.length) this.#stack = grown(this.#stack, top + 4);
        for (let q = 0; q < 4; q++) {
          const quarter = this.quarters[c * 4 + q] as number;
          if (quarter !== -1) this.#stack[top++] = quarter;
        }
        continue;
      }
      // Dots in the very same place push each other no way in particular, so they don't.
      if (near === 0) continue;
      const push = (strength * mass) / Math.max(near, NEAREST);
      fx += dx * push;
      fy += dy * push;
    }
    vx[i] = (vx[i] as number) + fx;
    vy[i] = (vy[i] as number) + fy;
  }

  /** Adds a square, holding nothing, and gives its number. */
  #square(midX: number, midY: number, half: number): number {
    if (this.count === this.holds.length) this.#grow();
    const c = this.count++;
    this.midX[c] = midX;
    this.midY[c] = midY;
    this.half[c] = half;
    this.mass[c] = 0;
    this.sumX[c] = 0;
    this.sumY[c] = 0;
    this.quarters.fill(-1, c * 4, c * 4 + 4);
    this.holds[c] = EMPTY;
    return c;
  }

  /** Puts dot `i` in square `c`, `depth` squares down, splitting the square when it held one dot already. */
  #place(c: number, i: number, depth: number): void {
    this.mass[c] = (this.mass[c] as number) + 1;
    this.sumX[c] = (this.sumX[c] as number) + (this.#x[i] as number);
    this.sumY[c] = (this.sumY[c] as number) + (this.#y[i] as number);
    const held = this.holds[c] as number;
    if (held === EMPTY) {
      this.holds[c] = i;
      return;
    }
    if (held === CROWD || depth >= DEEPEST) {
      this.holds[c] = CROWD;
      return;
    }
    if (held >= 0) {
      // The dot it held moves down into a quarter, and the new one follows.
      this.holds[c] = SPLIT;
      this.#place(this.#quarter(c, held), held, depth + 1);
    }
    this.#place(this.#quarter(c, i), i, depth + 1);
  }

  /** The quarter of square `c` that dot `i` falls in, made when it isn't there yet. */
  #quarter(c: number, i: number): number {
    const midX = this.midX[c] as number;
    const midY = this.midY[c] as number;
    const right = (this.#x[i] as number) >= midX;
    const below = (this.#y[i] as number) >= midY;
    const slot = c * 4 + (right ? 1 : 0) + (below ? 2 : 0);
    let quarter = this.quarters[slot] as number;
    if (quarter === -1) {
      const half = (this.half[c] as number) / 2;
      quarter = this.#square(midX + (right ? half : -half), midY + (below ? half : -half), half);
      this.quarters[slot] = quarter;
    }
    return quarter;
  }

  /** Doubles the room for squares. */
  #grow(): void {
    const size = this.holds.length * 2;
    this.midX = grownFloats(this.midX, size);
    this.midY = grownFloats(this.midY, size);
    this.half = grownFloats(this.half, size);
    this.mass = grownFloats(this.mass, size);
    this.sumX = grownFloats(this.sumX, size);
    this.sumY = grownFloats(this.sumY, size);
    this.quarters = grown(this.quarters, size * 4);
    this.holds = grown(this.holds, size);
  }
}

/** A longer copy of a list of whole numbers. */
function grown(list: Int32Array, size: number): Int32Array<ArrayBuffer> {
  const bigger = new Int32Array(Math.max(size, list.length * 2));
  bigger.set(list);
  return bigger;
}

function grownFloats(list: Float64Array, size: number): Float64Array<ArrayBuffer> {
  const bigger = new Float64Array(size);
  bigger.set(list);
  return bigger;
}
