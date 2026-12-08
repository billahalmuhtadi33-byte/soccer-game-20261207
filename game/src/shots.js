// The screenshot scenes behind ?shot=title|play|goal|end. Each one stages a real match state
// (score, clock, statistics, player positions) and lets the simulation settle for a few ticks,
// so the frame is what the game genuinely looks like at that moment and the same seed always
// gives the same frame. Together they show the whole game: the title screen with both teams
// lined up, open play with the ball in the attacking third, a goal celebration with the ball
// in the net, and the full-time panel with the final score and statistics.
import { CENTRE, MATCH, PITCH } from './config.js';
import { SCREEN_FULLTIME, SCREEN_PLAY, SCREEN_TITLE } from './render.js';

/** Place a player and freeze its AI target on the spot, so staging stays put while settling. */
function place(state, index, x, y, faceX, faceY) {
  const p = state.players[index];
  p.x = x;
  p.y = y;
  p.vx = 0;
  p.vy = 0;
  p.faceX = faceX;
  p.faceY = faceY;
  p.tx = x;
  p.ty = y;
  p.decide = 10;
  p.stun = 0;
  p.slide = 0;
}

/** Set score, clock and statistics to a plausible mid-match state. */
function setMatchState(state, { half, clockReal, score, shots, onTarget, passes, tackles, possession }) {
  state.half = half;
  state.clockReal = clockReal;
  state.score = [...score];
  for (let t = 0; t < 2; t += 1) {
    state.stats[t].shots = shots[t];
    state.stats[t].onTarget = onTarget[t];
    state.stats[t].passes = passes[t];
    state.stats[t].tackles = tackles[t];
    state.stats[t].possession = possession[t];
  }
}

/** Real seconds into the half for a displayed match-clock minute:second in that half. */
function clockRealFor(minutes, seconds) {
  return (minutes * 60 + seconds) / MATCH.matchSecondsPerReal;
}

function stageTitle(world) {
  world.startMatch(1);
  world.lineup();
  world.state.time = 1.2; // a pleasant phase for the pulsing prompt
  return { screen: SCREEN_TITLE };
}

function stagePlay(world) {
  const state = world.state;
  world.startMatch(1);
  state.attackingRight = [false, true]; // second half: Garuda attack the left goal
  setMatchState(state, {
    half: 2,
    clockReal: clockRealFor(18, 24), // shows as 2ND 63:24
    score: [2, 1],
    shots: [7, 5],
    onTarget: [4, 2],
    passes: [38, 31],
    tackles: [6, 8],
    possession: [68.5, 58.3],
  });
  // Garuda (0-4): keeper guarding the right goal, shape spread, No.9 driving at the left goal.
  place(state, 0, 1128, CENTRE.y, -1, 0);
  place(state, 1, 790, 296, -1, 0.2);
  place(state, 2, 565, 424, -1, -0.2);
  place(state, 3, 352, 328, -1, 0.12);
  place(state, 4, 302, 472, -1, -0.3);
  // Barracuda (5-9): keeper on the left line, defender pressing the carrier, cover behind.
  place(state, 5, 152, 358, 1, 0);
  place(state, 6, 288, 298, 1, 0.35);
  place(state, 7, 505, 318, 1, 0.1);
  place(state, 8, 705, 432, 1, -0.2);
  place(state, 9, 828, 258, 1, 0.15);
  state.ball.owner = 3;
  state.ball.lastTouch = 0;
  state.ball.x = 330;
  state.ball.y = 331;
  state.controlled = 3;
  state.phase = 'play';
  state.phaseTimer = 0;
  for (let i = 0; i < 6; i += 1) world.step(1 / 60, null, { autoAdvance: true });
  state.message = '';
  state.messageTimer = 0;
  // Show the aiming UI: mouse aim at the far corner, shot charging.
  state.aim.x = PITCH.x + 6;
  state.aim.y = CENTRE.y - 38;
  state.aim.active = true;
  state.charge = 0.45;
  state.controlled = 3;
  return { screen: SCREEN_PLAY };
}

function stageGoal(world) {
  const state = world.state;
  world.startMatch(1);
  state.attackingRight = [false, true];
  setMatchState(state, {
    half: 2,
    clockReal: clockRealFor(33, 10), // shows as 2ND 78:10
    score: [2, 1],
    shots: [9, 5],
    onTarget: [5, 2],
    passes: [47, 36],
    tackles: [7, 10],
    possession: [86, 70.3],
  });
  // Garuda celebrate around the left goal; Barracuda pick themselves up.
  place(state, 0, 1120, CENTRE.y, -1, 0);
  place(state, 1, 438, 296, -1, 0.2);
  place(state, 2, 322, 362, -1, 0);
  place(state, 3, 208, 318, -1, 0.3);
  place(state, 4, 254, 434, -1, -0.3);
  place(state, 5, 150, 296, 1, 0.2);
  place(state, 6, 302, 472, 1, -0.2);
  place(state, 7, 524, 382, 1, 0);
  place(state, 8, 684, 318, 1, 0.1);
  place(state, 9, 762, 442, 1, -0.1);
  state.ball.x = PITCH.x - 14; // in the net
  state.ball.y = CENTRE.y + 18;
  state.ball.vx = 0;
  state.ball.vy = 0;
  state.ball.owner = -1;
  state.ball.lastTouch = 0;
  state.goalTeam = 0;
  state.lastShooter = 3;
  state.phase = 'goal';
  state.phaseTimer = 2.3;
  state.message = 'GOAL!';
  state.messageTimer = 2.3;
  world.spawnConfetti(PITCH.x, CENTRE.y, 0);
  for (let i = 0; i < 16; i += 1) world.step(1 / 60, null, { autoAdvance: true });
  for (const p of state.players) if (p.team === 0) p.celebrate = 2.0;
  return { screen: SCREEN_PLAY };
}

function stageEnd(world) {
  const state = world.state;
  world.startMatch(1);
  state.attackingRight = [false, true];
  setMatchState(state, {
    half: 2,
    clockReal: MATCH.halfRealSeconds, // shows as 2ND 90:00
    score: [3, 1],
    shots: [11, 7],
    onTarget: [6, 3],
    passes: [64, 52],
    tackles: [9, 12],
    possession: [100.8, 79.2],
  });
  // Winners gather at the centre circle; the losers stand where the whistle found them.
  place(state, 0, 1078, CENTRE.y, -1, 0);
  place(state, 1, 704, 328, -1, 0.2);
  place(state, 2, 604, 338, -1, 0);
  place(state, 3, 662, 404, -1, -0.2);
  place(state, 4, 562, 424, -1, 0.2);
  place(state, 5, 172, CENTRE.y, 1, 0);
  place(state, 6, 384, 298, 1, 0.1);
  place(state, 7, 524, 472, 1, -0.1);
  place(state, 8, 762, 432, 1, 0);
  place(state, 9, 842, 302, 1, 0.1);
  state.ball.x = CENTRE.x;
  state.ball.y = CENTRE.y;
  state.ball.owner = -1;
  state.phase = 'fulltime';
  state.phaseTimer = 0;
  world.spawnConfetti(CENTRE.x, CENTRE.y, 0);
  for (let i = 0; i < 10; i += 1) world.step(1 / 60, null, { autoAdvance: true });
  for (const p of state.players) if (p.team === 0) p.celebrate = 3;
  return { screen: SCREEN_FULLTIME };
}

/** Stage the named scene (title, play, goal, end; anything else is title) and return its screen. */
export function stageShot(name, world) {
  if (name === 'play') return stagePlay(world);
  if (name === 'goal') return stageGoal(world);
  if (name === 'end') return stageEnd(world);
  return stageTitle(world);
}
