// Team AI: where each computer-controlled player runs, and when it passes, shoots or tackles.
//
// Every AI player re-decides a few times a second (the difficulty's `reaction` interval) and
// runs at its current target in between, which keeps movement smooth and cheap. The ideas are
// simple football ones: hold a formation shape that slides with the ball, send the nearest one
// or two players to press the carrier, dribble at goal and pass under pressure, shoot in range,
// and let the goalkeeper guard an arc in front of the goal, rush loose balls and dive at shots.
//
// This module also owns the pitch geometry helpers (which goal a team attacks, where a player's
// formation anchor is) because the world rules need the same answers for kickoffs and restarts.
import { CENTRE, GOAL, PITCH, PLAYER } from './config.js';
import { jitter } from './random.js';

/** +1 when the team attacks the right-hand goal this half, -1 when it attacks the left. */
export function attackDir(state, team) {
  return state.attackingRight[team] ? 1 : -1;
}

/** X of the goal line the team defends. */
export function ownGoalX(state, team) {
  return attackDir(state, team) > 0 ? PITCH.x : PITCH.x + PITCH.w;
}

/** X of the goal line the team attacks. */
export function targetGoalX(state, team) {
  return attackDir(state, team) > 0 ? PITCH.x + PITCH.w : PITCH.x;
}

/**
 * A player's formation anchor: its home spot, slid up or down the pitch with the ball so the
 * whole team moves as a unit, and pulled a little toward the ball's side. `fxShift` lets the
 * AI push anchors forward when attacking or drop them back when defending.
 */
export function anchorFor(state, player, fxShift = 0) {
  const dir = attackDir(state, player.team);
  const ownX = ownGoalX(state, player.team);
  const ballProgress = ((state.ball.x - ownX) * dir) / PITCH.w; // 0 at own goal, 1 at theirs
  const fx = clamp(player.fx + (ballProgress - 0.5) * 0.22 + fxShift, 0.02, 0.96);
  const x = ownX + dir * fx * PITCH.w;
  let y = PITCH.y + player.fy * PITCH.h;
  y += (state.ball.y - y) * 0.1;
  return { x, y };
}

export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function dist(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Index of the player nearest to a point, optionally restricted to one team / skipping GKs. */
export function nearestPlayer(state, x, y, team = -1, skipGk = false) {
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < state.players.length; i += 1) {
    const p = state.players[i];
    if (team >= 0 && p.team !== team) continue;
    if (skipGk && p.role === 'GK') continue;
    const d = dist(x, y, p.x, p.y);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

/** Distance from a player to the nearest opponent. */
function nearestOpponentDist(state, player) {
  let best = Infinity;
  for (const p of state.players) {
    if (p.team === player.team) continue;
    const d = dist(player.x, player.y, p.x, p.y);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Pick a pass target for the carrier: the teammate who is most open, reasonably forward and
 * not too far away. Returns a player index, or -1 when nobody is a sensible option.
 */
function choosePassTarget(state, carrier) {
  const dir = attackDir(state, carrier.team);
  let best = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < state.players.length; i += 1) {
    const mate = state.players[i];
    if (mate.team !== carrier.team || mate === carrier || mate.role === 'GK') continue;
    const d = dist(carrier.x, carrier.y, mate.x, mate.y);
    if (d < 40) continue; // too close to be a useful pass
    const forward = ((mate.x - carrier.x) * dir) / PITCH.w; // -1..1, positive is attacking
    const openness = Math.min(nearestOpponentDist(state, mate), 220) / 220;
    const score = forward * 1.6 + openness * 1.1 - d / 900;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/** Where a shot should aim: inside the far side of the mouth from the goalkeeper. */
function shotAim(state, shooter, random, spread) {
  const goalX = targetGoalX(state, shooter.team);
  const gk = state.players.find((p) => p.team !== shooter.team && p.role === 'GK');
  const side = gk && gk.y < CENTRE.y ? 1 : -1;
  const aimY = CENTRE.y + side * GOAL.mouth * 0.3 + jitter(random, GOAL.mouth * 0.16);
  const dx = goalX - shooter.x;
  const dy = aimY - shooter.y;
  const len = Math.sqrt(dx * dx + dy * dy) || 1;
  const angle = Math.atan2(dy / len, dx / len) + jitter(random, spread);
  return { dirX: Math.cos(angle), dirY: Math.sin(angle) };
}

/** Goalkeeper decision: guard the arc, rush loose balls, dive at shots, distribute catches. */
function goalkeeperControl(state, player, index, params, random, control) {
  const ball = state.ball;
  const dir = attackDir(state, player.team);
  const goalX = ownGoalX(state, player.team);
  const speedMul = params.speedMul * (0.72 + params.gk * 0.45);
  control.speedMul = speedMul;

  // Holding the ball: look up, then launch it long toward a midfielder or forward.
  if (ball.owner === index) {
    player.tx = player.x;
    player.ty = player.y;
    if (player.holdTime > 0.55) {
      const target = choosePassTarget(state, player);
      if (target >= 0) control.passTo = target;
      else control.shoot = { dirX: dir, dirY: jitter(random, 0.2), power: 0.75 };
      player.holdTime = 0;
    }
    return;
  }

  const ballSpeed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
  const distToBall = dist(player.x, player.y, ball.x, ball.y);

  // A shot on its way: dive toward where the ball will cross the goal line.
  const towardGoal = ball.vx * dir < -260 && Math.abs(ball.x - goalX) < 330;
  if (towardGoal && ball.owner < 0) {
    const t = (goalX - ball.x) / ball.vx;
    const yPred = clamp(ball.y + ball.vy * t, CENTRE.y - GOAL.mouth / 2 - 18, CENTRE.y + GOAL.mouth / 2 + 18);
    player.tx = goalX + dir * 12;
    player.ty = yPred;
    control.sprint = true;
    return;
  }

  // A slow loose ball the keeper can reach first: come and claim it.
  if (ball.owner < 0 && ballSpeed < 210 && distToBall < 165) {
    const oppNear = nearestPlayer(state, ball.x, ball.y, 1 - player.team);
    const oppDist = oppNear >= 0 ? dist(ball.x, ball.y, state.players[oppNear].x, state.players[oppNear].y) : Infinity;
    if (distToBall < oppDist - 6) {
      player.tx = ball.x + ball.vx * 0.2;
      player.ty = ball.y + ball.vy * 0.2;
      control.sprint = true;
      return;
    }
  }

  // Otherwise guard the arc: out from the line, tracking the ball's height, centred when the
  // ball is far away so a long shot still has to beat the keeper.
  const ballDistToGoal = Math.abs(ball.x - goalX);
  const track = clamp(1.15 - ballDistToGoal / 520, 0.3, 1);
  player.tx = goalX + dir * (24 + track * 16);
  player.ty = CENTRE.y + clamp(ball.y - CENTRE.y, -GOAL.mouth / 2 - 20, GOAL.mouth / 2 + 20) * track;
}

/** Carrier decision: dribble at goal, pass under pressure, shoot in range. */
function carrierControl(state, player, params, random, control) {
  const dir = attackDir(state, player.team);
  const goalX = targetGoalX(state, player.team);
  const distGoal = dist(player.x, player.y, goalX, CENTRE.y);
  const pressure = nearestOpponentDist(state, player);

  // In range with a sight of goal: shoot, harder from further out.
  if (distGoal < 288 && Math.abs(player.y - CENTRE.y) < 208) {
    const aim = shotAim(state, player, random, params.shotSpread);
    control.shoot = { dirX: aim.dirX, dirY: aim.dirY, power: clamp(distGoal / 430, 0.38, 1) };
    player.tx = player.x;
    player.ty = player.y;
    return;
  }

  // A defender is on top of the carrier: move the ball on.
  if (pressure < 68) {
    const target = choosePassTarget(state, player);
    if (target >= 0) {
      control.passTo = target;
      player.tx = player.x;
      player.ty = player.y;
      return;
    }
  }

  // Sometimes a pass is on even without pressure: a teammate far ahead in space.
  if (random() < 0.16) {
    const target = choosePassTarget(state, player);
    if (target >= 0) {
      const mate = state.players[target];
      const ahead = (mate.x - player.x) * dir;
      if (ahead > 120 && nearestOpponentDist(state, mate) > 95) {
        control.passTo = target;
        player.tx = player.x;
        player.ty = player.y;
        return;
      }
    }
  }

  // Dribble toward goal, veering away from the nearest defender and infield from the wings.
  let tx = goalX;
  let ty = CENTRE.y + (player.y - CENTRE.y) * 0.35;
  const opp = state.players[nearestPlayer(state, player.x, player.y, 1 - player.team)];
  if (opp) {
    const d = dist(player.x, player.y, opp.x, opp.y);
    if (d < 95 && d > 0.01) {
      tx += ((player.x - opp.x) / d) * 70;
      ty += ((player.y - opp.y) / d) * 70;
    }
  }
  player.tx = tx;
  player.ty = clamp(ty, PITCH.y + 30, PITCH.y + PITCH.h - 30);
  control.sprint = pressure > 115 && distGoal > 190;
}

/**
 * One AI player's decision for this step. Movement targets persist between decision ticks;
 * pass/shoot/tackle intents are produced only on a tick and consumed by the world immediately.
 * `params` carries the difficulty tuning for this player's team.
 */
export function aiControl(state, player, index, dt, params, random) {
  const control = {
    moveX: 0,
    moveY: 0,
    sprint: false,
    speedMul: params.speedMul,
    passTo: -1,
    passPoint: null,
    shoot: null,
    tackle: false,
  };
  const ball = state.ball;
  const isCarrier = ball.owner === index;

  player.decide -= dt;
  if (player.decide <= 0) {
    player.decide = params.reaction * (0.8 + random() * 0.4) * (isCarrier ? 0.6 : 1);

    if (player.role === 'GK') {
      goalkeeperControl(state, player, index, params, random, control);
    } else if (isCarrier) {
      carrierControl(state, player, params, random, control);
    } else if (ball.owner >= 0 && state.players[ball.owner].team === player.team) {
      // A teammate has it: push the shape forward and offer an angle.
      const anchor = anchorFor(state, player, 0.07);
      player.tx = anchor.x;
      player.ty = anchor.y;
    } else if (ball.owner >= 0) {
      // Defending: the nearest pressers hunt the carrier, everyone else drops into shape.
      const carrier = state.players[ball.owner];
      const myDist = dist(player.x, player.y, ball.x, ball.y);
      let rank = 0;
      for (const p of state.players) {
        if (p.team === player.team && p.role !== 'GK' && p !== player && dist(p.x, p.y, ball.x, ball.y) < myDist) rank += 1;
      }
      if (rank < params.pressers) {
        player.tx = carrier.x + carrier.vx * 0.22;
        player.ty = carrier.y + carrier.vy * 0.22;
        control.sprint = myDist > 90;
        if (myDist < PLAYER.tackleRange + 8 && player.tackleCd <= 0) control.tackle = true;
      } else {
        const anchor = anchorFor(state, player, -0.05);
        player.tx = anchor.x;
        player.ty = anchor.y;
      }
    } else {
      // Loose ball: the intended receiver and each team's nearest player chase it; the rest
      // hold shape. This is also the guarantee that a loose ball is always somebody's job.
      const chaser = nearestPlayer(state, ball.x, ball.y, player.team, true);
      if (index === chaser || index === ball.receiver) {
        const lead = clamp(dist(player.x, player.y, ball.x, ball.y) / 420, 0, 0.45);
        player.tx = ball.x + ball.vx * lead;
        player.ty = ball.y + ball.vy * lead;
        control.sprint = true;
      } else {
        const anchor = anchorFor(state, player, 0);
        player.tx = anchor.x;
        player.ty = anchor.y;
      }
    }
  } else if (player.role === 'GK') {
    // Keepers track the ball continuously rather than on the slower decision tick.
    goalkeeperControl(state, player, index, params, random, control);
  }

  // A presser already in range between ticks still gets its tackle attempt in.
  if (
    !isCarrier &&
    ball.owner >= 0 &&
    state.players[ball.owner].team !== player.team &&
    player.role !== 'GK' &&
    player.tackleCd <= 0 &&
    dist(player.x, player.y, ball.x, ball.y) < PLAYER.tackleRange
  ) {
    control.tackle = true;
  }

  // Turn the target into a movement direction; arrive gently instead of jittering on the spot.
  const dx = player.tx - player.x;
  const dy = player.ty - player.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d > 7) {
    control.moveX = dx / d;
    control.moveY = dy / d;
    if (control.sprint === false && d > 150) control.sprint = true;
  }
  return control;
}

/** A control that stands still: used outside open play (celebrations, set pieces). */
export function idleControl() {
  return { moveX: 0, moveY: 0, sprint: false, speedMul: 1, passTo: -1, passPoint: null, shoot: null, tackle: false };
}
