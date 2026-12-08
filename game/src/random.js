// A small seeded random number generator (mulberry32): the same seed gives the same match,
// which is what makes the screenshot scenes and the headless autotest repeatable. Every random
// choice in the simulation (shot spread, tackle outcomes, loose-ball bounces, confetti) draws
// from this one stream, never from Math.random.

export function createRandom(seed) {
  let a = seed | 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A float in [min, max) from the seeded stream. */
export function range(random, min, max) {
  return min + random() * (max - min);
}

/** A float in [-spread, +spread] from the seeded stream: aim error, bounce jitter, and so on. */
export function jitter(random, spread) {
  return (random() * 2 - 1) * spread;
}
