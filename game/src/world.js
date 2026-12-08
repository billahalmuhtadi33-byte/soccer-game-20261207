// The match itself: players, ball physics, the rules (goals, throw-ins, corners, goal kicks),
// the two-half match flow and the statistics. No drawing and no browser in here — step()
// advances one fixed 1/60 s tick and returns what happened as event flags, so the caller can
// play sounds and update announcements without the world knowing about screens.
//
// Robustness is a design goal: every way the ball can leave play has a restart that puts it
// back in someone's hands, a loose ball is always chased by the nearest player, and a watchdog
// recovers the ball if it ever sits still with nobody near it. A match therefore always reaches
// full time, which the headless autotest verifies.
import { BALL, CENTRE, DIFFICULTIES, FORMATION, GOAL, MATCH, PITCH, PLAYER } from './config.js';
import { aiControl, anchorFor, attackDir, clamp, dist, nearestPlayer, ownGoalX } from './ai.js';
import { jitter, range } from './random.js';

// Event flags returned by step(): the caller turns these into sound and announcements.
export const EV_GOAL = 1;
export const EV_WHISTLE = 2;
export const EV_WHISTLE_LONG = 4;
export const EV_KICK = 8;
export const EV_POST = 16;
export const EV_SAVE = 32;
export const EV_TACKLE = 64;
export const EV_CHEER = 128;
export const EV_RESTART = 256;

/** AI tuning for the player's own teammates: keen, but they leave the heroics to the human. */
const TEAMMATE_PARAMS = { speedMul: 0.98, reaction: 0.24, shotSpread: 0.12, tackle: 0.52, gk: 0.86, pressers: 1 };

function toParams(difficulty) {
  return {
    speedMul: difficulty.aiSpeed,
    reaction: difficulty.reaction,
    shotSpread: difficulty.shotSpread,
    tackle: difficulty.tackle,
    gk: difficulty.gk,
    pressers: difficulty.pressers,
  };
}

function freshStats() {
  return { shots: 0, onTarget: 0, passes: 0, tackles: 0, possession: 0 };
}

export function createWorld(random) {
  // ---- entities -----------------------------------------------------------
  const players = [];
  for (let team = 0; team < 2; team += 1) {
    for (const spot of FORMATION) {
      players.push({
        team,
        role: spot.role,
        num: spot.num,
        fx: spot.fx,
        fy: spot.fy,
        x: CENTRE.x,
        y: CENTRE.y,
        vx: 0,
        vy: 0,
        faceX: team === 0 ? 1 : -1,
        faceY: 0,
        kx: CENTRE.x, // kickoff spot to jog back to
        ky: CENTRE.y,
        tx: CENTRE.x, // AI movement target
        ty: CENTRE.y,
        stamina: 1,
        exhausted: false,
        tackleCd: 0,
        slide: 0,
        slideDirX: 1,
        slideDirY: 0,
        stun: 0,
        kickCd: 0,
        decide: 0,
        celebrate: 0,
        holdTime: 0,
      });
    }
  }

  const ball = { x: CENTRE.x, y: CENTRE.y, vx: 0, vy: 0, owner: -1, receiver: -1, lastTouch: 0, spin: 0 };

  // Confetti pool, allocated once: goal celebrations reuse it.
  const confetti = [];
  for (let i = 0; i < 180; i += 1) {
    confetti.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, rot: 0, vr: 0, w: 5, h: 8, color: '#fff', life: 0 });
  }

  const state = {
    phase: 'kickoff', // kickoff | play | goal | restart | halftime | fulltime
    phaseTimer: 0,
    time: 0, // animation clock, always running
    half: 1,
    clockReal: 0, // real seconds played in this half
    score: [0, 0],
    stats: [freshStats(), freshStats()],
    attackingRight: [true, false],
    difficulty: 1,
    players,
    ball,
    confetti,
    controlled: 2,
    switchTimer: 0,
    kickoffTeam: 0,
    goalTeam: -1,
    lastShooter: -1,
    shot: { active: false, team: -1, counted: false },
    restart: { kind: 'throw', team: 0, x: CENTRE.x, y: CENTRE.y, taker: -1 },
    message: '',
    messageTimer: 0,
    charge: 0, // human shot charge 0..1, mirrored for the power meter
    aim: { x: CENTRE.x, y: CENTRE.y, active: false },
    lastKickPower: 0.3,
    looseStill: 0,
    stuckEvents: 0,
    recoveries: 0,
  };

  let events = 0; // accumulated during one step, returned at its end

  function paramsFor(player, humanPresent) {
    if (player.team === 1) return toParams(DIFFICULTIES[state.difficulty]);
    return humanPresent ? TEAMMATE_PARAMS : toParams(DIFFICULTIES[1]);
  }

  // ---- kicking ------------------------------------------------------------

  /** Pass the ball to a teammate, leading them a little so the ball meets their run. */
  function doPassToPlayer(fromIdx, toIdx, speedOverride = 0) {
    const from = players[fromIdx];
    const to = players[toIdx];
    const d = dist(ball.x, ball.y, to.x, to.y);
    const speed = speedOverride > 0 ? speedOverride : clamp(d * 1.55, BALL.passMinSpeed, BALL.passMaxSpeed);
    const lead = (d / speed) * 0.72;
    const aimX = to.x + to.vx * lead;
    const aimY = to.y + to.vy * lead;
    const len = dist(ball.x, ball.y, aimX, aimY) || 1;
    ball.vx = ((aimX - ball.x) / len) * speed;
    ball.vy = ((aimY - ball.y) / len) * speed;
    ball.owner = -1;
    ball.receiver = toIdx;
    ball.lastTouch = from.team;
    from.kickCd = PLAYER.kickCooldown;
    state.stats[from.team].passes += 1;
    state.shot.active = false;
    state.lastKickPower = 0.32;
    events |= EV_KICK;
  }

  /** Pass into space toward a point (a human aim with no teammate on the line, or a corner). */
  function doPassToPoint(fromIdx, x, y, receiverIdx, speed) {
    const from = players[fromIdx];
    const len = dist(ball.x, ball.y, x, y) || 1;
    ball.vx = ((x - ball.x) / len) * speed;
    ball.vy = ((y - ball.y) / len) * speed;
    ball.owner = -1;
    ball.receiver = receiverIdx;
    ball.lastTouch = from.team;
    from.kickCd = PLAYER.kickCooldown;
    state.stats[from.team].passes += 1;
    state.shot.active = false;
    state.lastKickPower = 0.4;
    events |= EV_KICK;
  }

  /** Shoot: `power` 0..1 scales the speed; the shot is tracked for the on-target statistic. */
  function doShoot(fromIdx, dirX, dirY, power) {
    const from = players[fromIdx];
    const speed = BALL.shotBaseSpeed + power * BALL.shotPowerSpeed;
    ball.vx = dirX * speed;
    ball.vy = dirY * speed;
    ball.owner = -1;
    ball.receiver = -1;
    ball.lastTouch = from.team;
    from.kickCd = PLAYER.kickCooldown;
    state.stats[from.team].shots += 1;
    state.shot = { active: true, team: from.team, counted: false };
    state.lastShooter = fromIdx;
    state.lastKickPower = power;
    events |= EV_KICK;
  }

  /** A player takes possession of a loose ball; resolves any shot that was in flight. */
  function gainPossession(idx) {
    const p = players[idx];
    ball.owner = idx;
    ball.receiver = -1;
    ball.lastTouch = p.team;
    p.holdTime = 0;
    if (state.shot.active) {
      if (p.role === 'GK' && state.shot.team !== p.team) {
        if (!state.shot.counted) state.stats[state.shot.team].onTarget += 1;
        events |= EV_SAVE | EV_CHEER;
      }
      state.shot.active = false;
    }
  }

  /** A sliding tackle attempt: connects with probability `chance` when the ball is in reach. */
  function tackleAttempt(idx, chance) {
    const p = players[idx];
    if (p.tackleCd > 0 || p.stun > 0 || ball.owner === idx) return;
    p.tackleCd = PLAYER.tackleCooldown;
    p.slide = PLAYER.slideSeconds;
    const d = dist(p.x, p.y, ball.x, ball.y) || 1;
    p.slideDirX = (ball.x - p.x) / d;
    p.slideDirY = (ball.y - p.y) / d;
    events |= EV_TACKLE;
    if (ball.owner >= 0 && players[ball.owner].team !== p.team && d < PLAYER.tackleRange + 12) {
      if (random() < chance) {
        const beaten = players[ball.owner];
        beaten.stun = PLAYER.stunSeconds;
        ball.owner = -1;
        ball.receiver = -1;
        const angle = Math.atan2(ball.y - beaten.y, ball.x - beaten.x) + jitter(random, 0.7);
        const speed = range(random, 150, 270);
        ball.vx = Math.cos(angle) * speed;
        ball.vy = Math.sin(angle) * speed;
        ball.lastTouch = p.team;
        state.stats[p.team].tackles += 1;
        state.shot.active = false;
      } else {
        p.stun = PLAYER.stunSeconds; // slid past: briefly out of the game
      }
    }
  }

  // ---- human actions --------------------------------------------------------

  /** Human pass: the teammate best aligned with the aim (or movement) direction, else into space. */
  function humanPass(human) {
    const me = players[state.controlled];
    let dirX;
    let dirY;
    if (human.aimActive) {
      const len = dist(ball.x, ball.y, human.aimX, human.aimY) || 1;
      dirX = (human.aimX - ball.x) / len;
      dirY = (human.aimY - ball.y) / len;
    } else if (human.moveX !== 0 || human.moveY !== 0) {
      dirX = human.moveX;
      dirY = human.moveY;
    } else {
      dirX = me.faceX;
      dirY = me.faceY;
    }
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < players.length; i += 1) {
      const mate = players[i];
      if (mate.team !== 0 || i === state.controlled) continue;
      const d = dist(ball.x, ball.y, mate.x, mate.y) || 1;
      const dot = ((mate.x - ball.x) / d) * dirX + ((mate.y - ball.y) / d) * dirY;
      const score = dot * 2 - d / 800 - (mate.role === 'GK' ? 0.5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best >= 0 && bestScore > 0.25) {
      doPassToPlayer(state.controlled, best);
    } else {
      const x = clamp(ball.x + dirX * 180, PITCH.x + 16, PITCH.x + PITCH.w - 16);
      const y = clamp(ball.y + dirY * 180, PITCH.y + 16, PITCH.y + PITCH.h - 16);
      const receiver = nearestPlayer(state, x, y, 0, true);
      doPassToPoint(state.controlled, x, y, receiver, 360);
    }
  }

  /** Human shot: toward the mouse aim when there is one, else the way the player faces. */
  function humanShoot(human, chargeValue) {
    const me = players[state.controlled];
    let angle;
    if (human.aimActive) angle = Math.atan2(human.aimY - ball.y, human.aimX - ball.x);
    else angle = Math.atan2(me.faceY, me.faceX);
    angle += jitter(random, 0.02 + chargeValue * 0.05);
    doShoot(state.controlled, Math.cos(angle), Math.sin(angle), Math.max(chargeValue, 0.25));
  }

  // ---- match flow -----------------------------------------------------------

  function setMessage(text, seconds = 2.2) {
    state.message = text;
    state.messageTimer = seconds;
  }

  /** Kickoff spots: formation homes, with the kicking-off midfielder on the centre spot. */
  function kickoffSpots(kickoffTeam) {
    for (const p of players) {
      const dir = attackDir(state, p.team);
      const ownX = ownGoalX(state, p.team);
      const fx = p.team === kickoffTeam ? p.fx : Math.min(p.fx, 0.46);
      p.kx = ownX + dir * fx * PITCH.w;
      p.ky = PITCH.y + p.fy * PITCH.h;
    }
    const taker = players[kickoffTeam * 5 + 2]; // the midfielder
    taker.kx = CENTRE.x - attackDir(state, kickoffTeam) * 18;
    taker.ky = CENTRE.y;
  }

  /** Put the ball on the centre spot and send everyone to their kickoff spots. */
  function resetPositions(kickoffTeam, teleport = false) {
    state.kickoffTeam = kickoffTeam;
    kickoffSpots(kickoffTeam);
    for (const p of players) {
      if (teleport) {
        p.x = p.kx;
        p.y = p.ky;
      }
      p.vx = 0;
      p.vy = 0;
      p.stun = 0;
      p.slide = 0;
      p.celebrate = 0;
      p.decide = 0;
      p.faceX = attackDir(state, p.team);
      p.faceY = 0;
    }
    ball.x = CENTRE.x;
    ball.y = CENTRE.y;
    ball.vx = 0;
    ball.vy = 0;
    ball.owner = -1;
    ball.receiver = -1;
    ball.lastTouch = kickoffTeam;
    state.shot.active = false;
    state.phase = 'kickoff';
    state.phaseTimer = MATCH.kickoffSeconds;
    setMessage('Kick off', 1.4);
  }

  /** Title-screen lineup: two columns facing each other across the centre circle. */
  function lineup() {
    for (let i = 0; i < players.length; i += 1) {
      const p = players[i];
      const slot = i % 5;
      p.x = CENTRE.x + (p.team === 0 ? -88 : 88);
      p.y = CENTRE.y + (slot - 2) * 54;
      p.kx = p.x;
      p.ky = p.y;
      p.vx = 0;
      p.vy = 0;
      p.faceX = p.team === 0 ? 1 : -1;
      p.faceY = 0;
      p.celebrate = 0;
      p.stun = 0;
      p.slide = 0;
    }
    ball.x = CENTRE.x;
    ball.y = CENTRE.y;
    ball.vx = 0;
    ball.vy = 0;
    ball.owner = -1;
    ball.receiver = -1;
    state.phase = 'kickoff';
    state.phaseTimer = MATCH.kickoffSeconds;
  }

  function startMatch(difficultyIndex) {
    state.difficulty = clamp(difficultyIndex, 0, DIFFICULTIES.length - 1);
    state.score = [0, 0];
    state.stats = [freshStats(), freshStats()];
    state.half = 1;
    state.clockReal = 0;
    state.attackingRight = [true, false];
    state.stuckEvents = 0;
    state.recoveries = 0;
    for (const p of players) p.stamina = 1;
    resetPositions(0, true);
  }

  function startSecondHalf() {
    state.half = 2;
    state.clockReal = 0;
    state.attackingRight = [false, true];
    for (const p of players) p.stamina = Math.min(1, p.stamina + 0.4);
    resetPositions(1, true);
  }

  function endHalf() {
    events |= EV_WHISTLE_LONG;
    if (state.half === 1) {
      state.phase = 'halftime';
      state.phaseTimer = 0;
      setMessage('Half time', 3);
    } else {
      state.phase = 'fulltime';
      state.phaseTimer = 0;
      events |= EV_CHEER;
      const winner = state.score[0] === state.score[1] ? -1 : state.score[0] > state.score[1] ? 0 : 1;
      if (winner >= 0) {
        for (const p of players) if (p.team === winner) p.celebrate = 4;
        spawnConfetti(CENTRE.x, CENTRE.y, winner);
      }
      setMessage('Full time', 3);
    }
    ball.owner = -1;
    ball.vx = 0;
    ball.vy = 0;
  }

  /** The ball crossed a goal line inside the mouth: goal, celebration, then kickoff or the end. */
  function onGoal(scoringTeam) {
    state.score[scoringTeam] += 1;
    if (state.shot.active && !state.shot.counted) state.stats[scoringTeam].onTarget += 1;
    state.shot.active = false;
    state.goalTeam = scoringTeam;
    state.phase = 'goal';
    state.phaseTimer = MATCH.goalSeconds;
    const goalX = scoringTeam === 0 ? (state.attackingRight[0] ? PITCH.x + PITCH.w : PITCH.x) : state.attackingRight[1] ? PITCH.x + PITCH.w : PITCH.x;
    ball.x = goalX + (goalX === PITCH.x ? -14 : 14);
    ball.y = clamp(ball.y, CENTRE.y - GOAL.mouth / 2 + 10, CENTRE.y + GOAL.mouth / 2 - 10);
    ball.vx = 0;
    ball.vy = 0;
    ball.owner = -1;
    ball.receiver = -1;
    for (const p of players) if (p.team === scoringTeam) p.celebrate = MATCH.goalSeconds;
    spawnConfetti(goalX, CENTRE.y, scoringTeam);
    setMessage('GOAL!', MATCH.goalSeconds);
    events |= EV_GOAL | EV_CHEER | EV_WHISTLE;
  }

  /** Set up a throw-in, corner or goal kick: ball placed, taker chosen, play resumes shortly. */
  function setupRestart(kind, team, x, y) {
    state.phase = 'restart';
    state.phaseTimer = MATCH.restartSeconds;
    ball.x = x;
    ball.y = y;
    ball.vx = 0;
    ball.vy = 0;
    ball.owner = -1;
    ball.receiver = -1;
    state.shot.active = false;
    const taker = kind === 'goalkick' ? team * 5 : nearestPlayer(state, x, y, team, true);
    state.restart = { kind, team, x, y, taker };
    const label = kind === 'throw' ? 'Throw-in' : kind === 'corner' ? 'Corner' : 'Goal kick';
    setMessage(`${label} · ${team === 0 ? 'Garuda' : 'Barracuda'}`, 2.0);
    events |= EV_RESTART;
  }

  /** Play the restart in: a throw to a teammate, a corner cross, or a long goal kick. */
  function playRestart() {
    const { kind, team, taker } = state.restart;
    const p = players[taker];
    const dir = attackDir(state, team);
    p.x = ball.x - dir * 14;
    p.y = ball.y;
    p.faceX = dir;
    p.faceY = 0;
    ball.owner = taker;
    if (kind === 'throw') {
      let best = -1;
      let bestDist = Infinity;
      for (let i = 0; i < players.length; i += 1) {
        const mate = players[i];
        if (mate.team !== team || i === taker || mate.role === 'GK') continue;
        const d = dist(ball.x, ball.y, mate.x, mate.y);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      }
      if (best >= 0) doPassToPlayer(taker, best, 300);
    } else if (kind === 'corner') {
      const goalX = dir > 0 ? PITCH.x + PITCH.w : PITCH.x;
      const spotX = goalX - dir * 95;
      const spotY = CENTRE.y + jitter(random, 36);
      const receiver = nearestPlayer(state, spotX, spotY, team, true);
      doPassToPoint(taker, spotX, spotY, receiver, 440);
    } else {
      doPassToPlayer(taker, team * 5 + 2, 540); // goalkeeper launches it to the midfielder
    }
    state.phase = 'play';
    events |= EV_WHISTLE;
  }

  // ---- confetti ---------------------------------------------------------------

  const CONFETTI_COLORS = ['#ffd94d', '#ffffff', '#57d977', '#4fc3f7', '#ff8a5e'];

  function spawnConfetti(x, y, team) {
    const kit = team === 0 ? '#0e7c86' : '#e4572e';
    let spawned = 0;
    for (const c of confetti) {
      if (c.active) continue;
      c.active = true;
      c.x = x + jitter(random, 60);
      c.y = y + jitter(random, 40);
      c.vx = jitter(random, 190);
      c.vy = -range(random, 120, 340);
      c.rot = range(random, 0, Math.PI * 2);
      c.vr = jitter(random, 9);
      c.w = range(random, 4, 7);
      c.h = range(random, 6, 11);
      c.color = spawned % 3 === 0 ? kit : CONFETTI_COLORS[Math.floor(random() * CONFETTI_COLORS.length)];
      c.life = range(random, 1.6, 3.0);
      spawned += 1;
      if (spawned >= 90) break;
    }
  }

  function updateConfetti(dt) {
    for (const c of confetti) {
      if (!c.active) continue;
      c.life -= dt;
      if (c.life <= 0) {
        c.active = false;
        continue;
      }
      c.vy += 300 * dt;
      c.vx *= Math.exp(-1.1 * dt);
      c.vy *= Math.exp(-0.55 * dt);
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.rot += c.vr * dt;
    }
  }

  // ---- movement ----------------------------------------------------------------

  /** Apply one player's control for a tick: stamina, velocity easing, pitch bounds, facing. */
  function applyControl(p, control, dt) {
    let wantX = 0;
    let wantY = 0;
    let sprinting = false;
    if (p.stun > 0) {
      // Beaten: stand and recover.
    } else if (p.slide > 0) {
      wantX = p.slideDirX * 335;
      wantY = p.slideDirY * 335;
    } else {
      const moving = control.moveX !== 0 || control.moveY !== 0;
      sprinting = control.sprint && moving && !p.exhausted && p.stamina > 0.02;
      const speed = PLAYER.speed * control.speedMul * (sprinting ? PLAYER.sprintMul : 1);
      wantX = control.moveX * speed;
      wantY = control.moveY * speed;
    }
    if (sprinting) {
      p.stamina -= PLAYER.staminaDrain * dt;
      if (p.stamina <= 0.12) p.exhausted = true;
    } else {
      p.stamina = Math.min(1, p.stamina + PLAYER.staminaRegen * dt);
      if (p.stamina > 0.35) p.exhausted = false;
    }
    const ease = Math.min(1, PLAYER.accel * dt);
    p.vx += (wantX - p.vx) * ease;
    p.vy += (wantY - p.vy) * ease;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.x = clamp(p.x, PITCH.x - 36, PITCH.x + PITCH.w + 36);
    p.y = clamp(p.y, PITCH.y - 32, PITCH.y + PITCH.h + 32);
    const speedNow = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    if (speedNow > 25) {
      p.faceX = p.vx / speedNow;
      p.faceY = p.vy / speedNow;
    }
  }

  /** A simple run-toward control, used for kickoff jogs and restart positioning. */
  function moveToward(p, x, y, speedMul = 1.05) {
    const d = dist(p.x, p.y, x, y);
    if (d < 6) return { moveX: 0, moveY: 0, sprint: false, speedMul, passTo: -1, passPoint: null, shoot: null, tackle: false };
    return {
      moveX: (x - p.x) / d,
      moveY: (y - p.y) / d,
      sprint: d > 130,
      speedMul,
      passTo: -1,
      passPoint: null,
      shoot: null,
      tackle: false,
    };
  }

  /** Keep bodies from stacking: overlapping players push each other apart. */
  function separatePlayers() {
    const minDist = PLAYER.radius * 2 - 2;
    for (let i = 0; i < players.length; i += 1) {
      for (let j = i + 1; j < players.length; j += 1) {
        const a = players[i];
        const b = players[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > 0.01 && d < minDist) {
          const push = ((minDist - d) / d) * 0.5;
          a.x -= dx * push;
          a.y -= dy * push;
          b.x += dx * push;
          b.y += dy * push;
        }
      }
    }
  }

  /** Which Garuda player the human drives: the carrier, else the nearest to the ball. */
  function chooseControlled(dt, humanPresent) {
    if (ball.owner >= 0 && players[ball.owner].team === 0) {
      state.controlled = ball.owner;
      return;
    }
    state.switchTimer -= dt;
    if (state.switchTimer > 0) return;
    state.switchTimer = 0.18;
    let candidate = nearestPlayer(state, ball.x, ball.y, 0, true);
    const gk = players[0];
    if (dist(gk.x, gk.y, ball.x, ball.y) < 72 && ball.owner < 0) candidate = 0;
    if (candidate < 0 || candidate === state.controlled) return;
    const current = players[state.controlled];
    if (!humanPresent || dist(players[candidate].x, players[candidate].y, ball.x, ball.y) < dist(current.x, current.y, ball.x, ball.y) - 16) {
      state.controlled = candidate;
    }
  }

  // ---- ball ---------------------------------------------------------------------

  const POSTS = [
    { x: PITCH.x, y: CENTRE.y - GOAL.mouth / 2 },
    { x: PITCH.x, y: CENTRE.y + GOAL.mouth / 2 },
    { x: PITCH.x + PITCH.w, y: CENTRE.y - GOAL.mouth / 2 },
    { x: PITCH.x + PITCH.w, y: CENTRE.y + GOAL.mouth / 2 },
  ];

  /** Goal / out-of-bounds checks. Returns true when play stopped (goal or restart set up). */
  function checkBounds() {
    const inMouth = Math.abs(ball.y - CENTRE.y) < GOAL.mouth / 2 - 1;
    if (ball.x < PITCH.x - BALL.radius) {
      const defending = state.attackingRight[0] ? 0 : 1; // team defending the left goal
      if (inMouth) onGoal(1 - defending);
      else if (ball.lastTouch === defending) {
        setupRestart('corner', 1 - defending, PITCH.x + 8, ball.y < CENTRE.y ? PITCH.y + 8 : PITCH.y + PITCH.h - 8);
      } else {
        setupRestart('goalkick', defending, PITCH.x + 42, CENTRE.y + (ball.y < CENTRE.y ? -28 : 28));
      }
      return true;
    }
    if (ball.x > PITCH.x + PITCH.w + BALL.radius) {
      const defending = state.attackingRight[0] ? 1 : 0; // team defending the right goal
      if (inMouth) onGoal(1 - defending);
      else if (ball.lastTouch === defending) {
        setupRestart('corner', 1 - defending, PITCH.x + PITCH.w - 8, ball.y < CENTRE.y ? PITCH.y + 8 : PITCH.y + PITCH.h - 8);
      } else {
        setupRestart('goalkick', defending, PITCH.x + PITCH.w - 42, CENTRE.y + (ball.y < CENTRE.y ? -28 : 28));
      }
      return true;
    }
    if (ball.y < PITCH.y - BALL.radius || ball.y > PITCH.y + PITCH.h + BALL.radius) {
      const y = ball.y < CENTRE.y ? PITCH.y + 6 : PITCH.y + PITCH.h - 6;
      setupRestart('throw', 1 - ball.lastTouch, clamp(ball.x, PITCH.x + 14, PITCH.x + PITCH.w - 14), y);
      return true;
    }
    return false;
  }

  /** One tick of ball physics: dribbling, rolling, posts, bodies, saves and the boundaries. */
  function updateBall(dt) {
    if (ball.owner >= 0) {
      const owner = players[ball.owner];
      owner.holdTime += dt;
      const ownerSpeed = Math.sqrt(owner.vx * owner.vx + owner.vy * owner.vy);
      const offset = BALL.dribbleOffset + clamp(ownerSpeed / 320, 0, 1) * 10;
      const targetX = owner.x + owner.faceX * offset;
      const targetY = owner.y + owner.faceY * offset;
      const ease = Math.min(1, dt * 16);
      ball.x += (targetX - ball.x) * ease;
      ball.y += (targetY - ball.y) * ease;
      ball.vx = owner.vx;
      ball.vy = owner.vy;
      ball.spin += ownerSpeed * dt * 0.05;
      state.stats[owner.team].possession += dt;
      checkBounds(); // a carrier can dribble the ball over a line: goal or restart still applies
      return;
    }

    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    const decay = Math.exp(-BALL.friction * dt);
    ball.vx *= decay;
    ball.vy *= decay;
    const speed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
    if (speed > BALL.maxSpeed) {
      ball.vx *= BALL.maxSpeed / speed;
      ball.vy *= BALL.maxSpeed / speed;
    }
    ball.spin += speed * dt * 0.06;

    // Posts: reflect with a clang. Hitting the woodwork counts as on target.
    for (const post of POSTS) {
      const d = dist(ball.x, ball.y, post.x, post.y);
      const reach = GOAL.postR + BALL.radius;
      if (d > 0.01 && d < reach) {
        const nx = (ball.x - post.x) / d;
        const ny = (ball.y - post.y) / d;
        const dot = ball.vx * nx + ball.vy * ny;
        if (dot < 0) {
          ball.vx = (ball.vx - 2 * dot * nx) * 0.72;
          ball.vy = (ball.vy - 2 * dot * ny) * 0.72;
          events |= EV_POST;
          if (state.shot.active && !state.shot.counted) {
            state.stats[state.shot.team].onTarget += 1;
            state.shot.counted = true;
          }
        }
        ball.x = post.x + nx * reach;
        ball.y = post.y + ny * reach;
      }
    }

    // Bodies: take a slow ball, catch or parry a shot (goalkeepers), block a fast one.
    for (let i = 0; i < players.length; i += 1) {
      const p = players[i];
      if (p.kickCd > 0 || p.stun > 0) continue;
      const reach = BALL.controlRadius + (p.role === 'GK' ? 7 : 0);
      if (dist(p.x, p.y, ball.x, ball.y) >= reach) continue;
      const ballSpeed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
      if (p.role === 'GK' && state.shot.active && state.shot.team !== p.team) {
        const params = paramsFor(p, false);
        const catchChance = params.gk * clamp(1.35 - ballSpeed / 800, 0.3, 1);
        if (random() < catchChance) {
          gainPossession(i); // caught: gainPossession records the save
        } else {
          // Parried well away from goal, out to the side the ball was heading, so the
          // rebound clears the danger area instead of dropping for a follow-up shot.
          const dir = attackDir(state, p.team);
          const side = ball.y < CENTRE.y ? -1 : 1;
          ball.vx = dir * range(random, 210, 330);
          ball.vy = side * range(random, 190, 330);
          ball.lastTouch = p.team;
          if (!state.shot.counted) state.stats[state.shot.team].onTarget += 1;
          state.shot.active = false;
          events |= EV_SAVE | EV_CHEER;
        }
        break;
      }
      if (ballSpeed <= BALL.catchSpeed || i === ball.receiver) {
        gainPossession(i);
        break;
      }
      // A fast ball off a body: blocked loose, and a blocked shot is not on target.
      ball.vx = -ball.vx * 0.22 + jitter(random, 130);
      ball.vy = -ball.vy * 0.22 + jitter(random, 130);
      ball.lastTouch = p.team;
      if (state.shot.active && state.shot.team !== p.team) state.shot.active = false;
      events |= EV_TACKLE;
      break;
    }

    checkBounds();
  }

  // ---- the step -------------------------------------------------------------------

  /**
   * Advance one fixed tick. `human` is the human player's control for this tick, or null for
   * an AI-versus-AI match (screenshot staging and the autotest). `opts.autoAdvance` lets
   * half-time flow into the second half without waiting for a key press.
   */
  function step(dt, human, opts = {}) {
    events = 0;
    state.time += dt;
    updateConfetti(dt);
    if (state.messageTimer > 0) state.messageTimer -= dt;
    for (const p of players) {
      if (p.tackleCd > 0) p.tackleCd -= dt;
      if (p.kickCd > 0) p.kickCd -= dt;
      if (p.stun > 0) p.stun -= dt;
      if (p.slide > 0) p.slide -= dt;
      if (p.celebrate > 0) p.celebrate -= dt;
    }
    state.charge = human ? human.charge : 0;
    if (human) {
      state.aim.x = human.aimX;
      state.aim.y = human.aimY;
      state.aim.active = human.aimActive;
    } else {
      state.aim.active = false;
    }

    if (state.phase === 'halftime') {
      state.phaseTimer += dt;
      if (opts.autoAdvance && state.phaseTimer > 1.4) startSecondHalf();
      return events;
    }
    if (state.phase === 'fulltime') {
      state.phaseTimer += dt;
      return events;
    }

    state.clockReal += dt;
    chooseControlled(dt, !!human);

    if (state.phase === 'kickoff') {
      for (const p of players) applyControl(p, moveToward(p, p.kx, p.ky, 1.12), dt);
      separatePlayers();
      state.phaseTimer -= dt;
      if (state.phaseTimer <= 0) {
        const taker = state.kickoffTeam * 5 + 2;
        ball.owner = taker;
        ball.lastTouch = state.kickoffTeam;
        doPassToPlayer(taker, state.kickoffTeam * 5 + 1); // played back to the defender
        state.phase = 'play';
        events |= EV_WHISTLE;
      }
    } else if (state.phase === 'goal') {
      for (const p of players) {
        // Scorers celebrate on the spot; the conceding team walks back toward shape.
        const anchor = anchorFor(state, p, 0);
        const control = p.team === state.goalTeam ? moveToward(p, p.x, p.y) : moveToward(p, anchor.x, anchor.y, 0.8);
        applyControl(p, control, dt);
      }
      separatePlayers();
      state.phaseTimer -= dt;
      if (state.phaseTimer <= 0) {
        if (state.clockReal >= MATCH.halfRealSeconds) endHalf();
        else resetPositions(1 - state.goalTeam);
      }
    } else if (state.phase === 'restart') {
      for (let i = 0; i < players.length; i += 1) {
        const p = players[i];
        if (i === state.restart.taker) {
          applyControl(p, moveToward(p, state.restart.x, state.restart.y, 1.1), dt);
        } else {
          const anchor = anchorFor(state, p, p.team === state.restart.team ? 0.04 : -0.02);
          applyControl(p, moveToward(p, anchor.x, anchor.y, 0.95), dt);
        }
      }
      separatePlayers();
      state.phaseTimer -= dt;
      if (state.phaseTimer <= 0) playRestart();
    } else {
      // Open play: gather controls, apply actions, move bodies, then the ball.
      for (let i = 0; i < players.length; i += 1) {
        const p = players[i];
        if (human && i === state.controlled) {
          if (ball.owner === i) {
            if (human.pass) humanPass(human);
            else if (human.shotReleased) humanShoot(human, human.shotCharge);
          } else if (human.tackle) {
            tackleAttempt(i, 0.82);
          }
          applyControl(
            p,
            { moveX: human.moveX, moveY: human.moveY, sprint: human.sprint, speedMul: 1, passTo: -1, passPoint: null, shoot: null, tackle: false },
            dt,
          );
        } else {
          const params = paramsFor(p, !!human);
          const control = aiControl(state, p, i, dt, params, random);
          if (ball.owner === i) {
            if (control.passTo >= 0) doPassToPlayer(i, control.passTo);
            else if (control.shoot) doShoot(i, control.shoot.dirX, control.shoot.dirY, control.shoot.power);
          } else if (control.tackle) {
            tackleAttempt(i, params.tackle);
          }
          applyControl(p, control, dt);
        }
      }
      separatePlayers();
      updateBall(dt);

      // Watchdog: a loose, still ball is always somebody's job — but if five seconds pass
      // with no taker, hand it to the nearest player rather than let the match stall.
      const ballSpeed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
      if (state.phase === 'play' && ball.owner < 0 && ballSpeed < 14) {
        state.looseStill += dt;
        if (state.looseStill > 5) {
          const nearest = nearestPlayer(state, ball.x, ball.y);
          if (nearest >= 0) {
            ball.x = players[nearest].x;
            ball.y = players[nearest].y;
            gainPossession(nearest);
          }
          state.recoveries += 1;
          state.looseStill = 0;
        }
      } else {
        state.looseStill = 0;
      }

      // Numerical safety net: a NaN anywhere restarts play from the centre spot.
      if (!Number.isFinite(ball.x + ball.y) || players.some((p) => !Number.isFinite(p.x + p.y))) {
        state.stuckEvents += 1;
        resetPositions(state.kickoffTeam, true);
      }

      if (state.phase === 'play' && state.clockReal >= MATCH.halfRealSeconds) endHalf();
    }

    return events;
  }

  /** Move on from a waiting phase (half-time) when the player presses Enter. */
  function advancePhase() {
    if (state.phase === 'halftime') startSecondHalf();
  }

  lineup();
  return { state, step, startMatch, startSecondHalf, advancePhase, lineup, resetPositions, spawnConfetti, gainPossession };
}
