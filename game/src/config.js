// Every tuning number, colour and piece of layout in one place. The match is played on a fixed
// 1280x720 logical field; the renderer scales it to the window, so no rule below depends on the
// screen size. The whole pitch is always on screen: this is a small-sided street-cup game, so
// both goals, both teams and the ball are visible in every frame.

/** The full logical canvas. */
export const FIELD = { width: 1280, height: 720 };

/**
 * The pitch rectangle inside the canvas. The bands above and below it are the crowd stands,
 * which is where the scoreboard (top) and the control hints (bottom) live.
 */
export const PITCH = { x: 120, y: 150, w: 1040, h: 430 };

/** Pitch centre: halfway line x, and the y both goals are centred on. */
export const CENTRE = { x: PITCH.x + PITCH.w / 2, y: PITCH.y + PITCH.h / 2 };

/** Goal geometry: mouth height (the gap between the posts), net depth, post radius. */
export const GOAL = { mouth: 132, depth: 30, postR: 5 };

/** The simulation's fixed step, in seconds: 60 updates a second whatever the display's rate. */
export const STEP = 1 / 60;

/**
 * Match timing. Each half lasts 90 real seconds and is shown as 45 match minutes, so the clock
 * runs 30 match-seconds per real second and a full match takes about three minutes.
 */
export const MATCH = {
  halfRealSeconds: 90,
  matchSecondsPerReal: 30,
  kickoffSeconds: 1.1, // pause at the centre spot before the whistle
  goalSeconds: 3.2, // goal celebration before the restart
  restartSeconds: 1.0, // throw-in / corner / goal-kick setup before the ball is played in
};

/** The two clubs. Team 0 is the player's Garuda; team 1 is the AI's Barracuda. */
export const TEAMS = [
  {
    name: 'Garuda',
    abbr: 'GAR',
    kit: '#0e7c86', // teal shirt
    kitDark: '#0a5a61',
    shorts: '#f4f6f5', // white shorts
    socks: '#0e7c86',
    gkKit: '#f2c94c', // gold goalkeeper
    gkShorts: '#263238',
    skin: '#c98d5f',
  },
  {
    name: 'Barracuda',
    abbr: 'BAR',
    kit: '#e4572e', // coral shirt
    kitDark: '#b83f1e',
    shorts: '#1c1c22', // black shorts
    socks: '#e4572e',
    gkKit: '#7b5ea7', // purple goalkeeper
    gkShorts: '#1c1c22',
    skin: '#8a5a3b',
  },
];

/**
 * The 5v5 shape: goalkeeper, defender, midfielder and two forwards. `fx` is measured from the
 * team's own goal line (0) toward the goal it attacks (1); `fy` runs across the pitch. Anchors
 * slide with the ball during play, so the shape breathes instead of standing still.
 */
export const FORMATION = [
  { role: 'GK', num: 1, fx: 0.03, fy: 0.5 },
  { role: 'DF', num: 4, fx: 0.24, fy: 0.5 },
  { role: 'MF', num: 8, fx: 0.45, fy: 0.5 },
  { role: 'FW', num: 9, fx: 0.64, fy: 0.3 },
  { role: 'FW', num: 10, fx: 0.64, fy: 0.7 },
];

/** Player body and movement numbers (speeds in logical pixels per second). */
export const PLAYER = {
  radius: 13,
  speed: 218, // cruising pace; sprint multiplies it
  sprintMul: 1.45,
  accel: 11, // how fast velocity eases toward the wanted velocity (per second)
  staminaDrain: 0.24, // sprinting costs this much stamina per second (bar is 0..1)
  staminaRegen: 0.13,
  tackleRange: 36, // a tackle connects when the ball is this close
  tackleCooldown: 0.85,
  slideSeconds: 0.34,
  stunSeconds: 0.45, // beaten by a tackle, or slid past the ball
  kickCooldown: 0.22, // after kicking, a player cannot instantly re-take the ball
};

/** Ball numbers: rolling friction, control distances and kicking power. */
export const BALL = {
  radius: 8,
  friction: 0.85, // exponential decay per second while the ball rolls free
  maxSpeed: 940,
  controlRadius: 27, // a player this close to a slow ball takes possession
  catchSpeed: 300, // above this speed a loose ball deflects off bodies instead of being taken
  dribbleOffset: 21, // the ball sits this far ahead of its carrier
  passMinSpeed: 250,
  passMaxSpeed: 540,
  shotBaseSpeed: 350, // shot speed at zero charge…
  shotPowerSpeed: 580, // …plus this much at full charge
  chargeSeconds: 0.9, // holding shoot this long reaches full power
  tapSeconds: 0.2, // a shoot-button press shorter than this is a pass, not a shot
};

/**
 * Difficulty settings, chosen on the title screen. They tune only the AI opponent (and, a
 * little, the player's AI teammates): pace, how often it re-decides, shot spread, tackle and
 * goalkeeper skill, and how many players press the ball carrier.
 */
export const DIFFICULTIES = [
  { name: 'Amateur', aiSpeed: 0.87, reaction: 0.34, shotSpread: 0.2, tackle: 0.42, gk: 0.68, pressers: 1 },
  { name: 'Pro', aiSpeed: 1.0, reaction: 0.22, shotSpread: 0.13, tackle: 0.6, gk: 0.85, pressers: 2 },
  { name: 'Legend', aiSpeed: 1.13, reaction: 0.13, shotSpread: 0.07, tackle: 0.76, gk: 1.0, pressers: 2 },
];

/** Colours for the stadium, pitch, HUD and panels. */
export const PALETTE = {
  backdrop: '#0d1117',
  standDark: '#1a2233',
  standLight: '#232f47',
  banner: '#f2c94c',
  grassA: '#2e8b3e',
  grassB: '#278036',
  grassEdge: '#1f6b2c',
  line: 'rgba(255,255,255,0.92)',
  net: 'rgba(255,255,255,0.45)',
  post: '#f5f7fa',
  ball: '#ffffff',
  ballMark: '#1c1c22',
  panel: 'rgba(13,18,28,0.88)',
  panelEdge: 'rgba(255,255,255,0.16)',
  text: '#eef1f5',
  muted: '#a7b0c0',
  accent: '#ffd94d',
  good: '#57d977',
  bad: '#ff6b5e',
};

/** System font stack only — the game loads no web fonts and makes no network requests. */
export const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Title-screen difficulty boxes; shared by the renderer (draws them) and input (clicks). */
export const TITLE_DIFF = { y: 150, w: 176, h: 46, gap: 18 };

/** Where the chosen difficulty is remembered between visits (this browser only). */
export const DIFF_KEY = 'nusantara-street-cup.difficulty';
