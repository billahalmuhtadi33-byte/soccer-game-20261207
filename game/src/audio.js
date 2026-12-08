// Procedural sound, synthesised live with WebAudio: no audio files, no network requests.
// The referee's whistle, kick thumps, the clang of a post, tackle thuds, UI blips and a crowd
// that swells on goals and saves. Browsers only start audio after a user gesture, so the
// context is created lazily on the first key press or click (`unlock`), and every call is
// guarded so a silent or blocked context can never break the game. M mutes.

export function createAudio() {
  let context = null;
  let master = null;
  let noiseBuffer = null;
  let muted = false;

  function unlock() {
    if (context !== null) {
      if (context.state === 'suspended') context.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      context = new AC();
      master = context.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(context.destination);
      // One shared second of white noise, reused by the crowd and thuds.
      noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    } catch {
      context = null; // audio is decoration: a failure here must never stop the match
    }
  }

  function setMuted(value) {
    muted = value;
    if (master) master.gain.value = muted ? 0 : 0.5;
  }

  function isMuted() {
    return muted;
  }

  /** A short oscillator blip with a pitch glide; the building block for whistles and UI. */
  function tone(freqFrom, freqTo, seconds, type, gainValue, delay = 0) {
    if (!context || !master) return;
    try {
      const t0 = context.currentTime + delay;
      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqFrom, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqTo), t0 + seconds);
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(gainValue, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
      osc.connect(gain).connect(master);
      osc.start(t0);
      osc.stop(t0 + seconds + 0.05);
    } catch { /* ignore */ }
  }

  /** Filtered noise burst; the building block for thumps, thuds and the crowd. */
  function noise(seconds, filterFreq, type, gainValue, delay = 0, swell = 0) {
    if (!context || !master || !noiseBuffer) return;
    try {
      const t0 = context.currentTime + delay;
      const source = context.createBufferSource();
      source.buffer = noiseBuffer;
      source.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = filterFreq;
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(gainValue, t0 + Math.max(0.01, swell));
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
      source.connect(filter).connect(gain).connect(master);
      source.start(t0, Math.random());
      source.stop(t0 + seconds + 0.05);
    } catch { /* ignore */ }
  }

  /** Referee's whistle: a shrill trill. `long` for half-time and full-time. */
  function whistle(long = false) {
    const bursts = long ? 3 : 1;
    for (let i = 0; i < bursts; i += 1) {
      tone(2350, 2280, long ? 0.34 : 0.22, 'square', 0.05, i * 0.16);
      tone(2450, 2380, long ? 0.34 : 0.22, 'square', 0.035, i * 0.16);
    }
  }

  /** Boot on ball: a low thump whose weight follows the kick's power (0..1). */
  function kick(power = 0.4) {
    noise(0.09 + power * 0.08, 320 + power * 260, 'lowpass', 0.22 + power * 0.25);
    tone(120, 55, 0.1, 'sine', 0.18 + power * 0.2);
  }

  /** The metallic clang of a shot striking the post. */
  function post() {
    tone(1180, 1140, 0.5, 'triangle', 0.14);
    tone(1760, 1700, 0.34, 'triangle', 0.08);
    tone(640, 620, 0.22, 'sine', 0.1);
  }

  /** A sliding tackle: grass and a soft body thud. */
  function tackle() {
    noise(0.16, 700, 'bandpass', 0.14);
    tone(90, 50, 0.12, 'sine', 0.12);
  }

  /** Crowd swell: `big` for a goal, smaller for a save or a near miss. */
  function cheer(big = false) {
    noise(big ? 2.6 : 1.1, 900, 'bandpass', big ? 0.34 : 0.16, 0, big ? 0.25 : 0.12);
    noise(big ? 2.2 : 0.9, 1500, 'bandpass', big ? 0.18 : 0.08, 0.06, 0.3);
    if (big) {
      // A little horn line over the roar.
      tone(392, 392, 0.5, 'sawtooth', 0.05, 0.05);
      tone(523, 523, 0.5, 'sawtooth', 0.05, 0.18);
      tone(659, 659, 0.8, 'sawtooth', 0.06, 0.31);
    }
  }

  /** Menu blip for difficulty changes and confirmations. */
  function blip() {
    tone(660, 880, 0.07, 'triangle', 0.08);
  }

  return { unlock, setMuted, isMuted, whistle, kick, post, tackle, cheer, blip };
}
