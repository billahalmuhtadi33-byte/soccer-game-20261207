// Boot and the one loop: input is read every frame, the world advances in fixed 1/60 s steps
// (several in a slow frame, none in a fast one), and the renderer paints what is there. The
// game moves between title, play, paused, half-time and full-time screens; the world events
// (goals, whistles, kicks, saves) drive the procedural sound and the spoken status line.
//
// URL parameters:
//   ?seed=N            fixes every random choice in the match
//   ?shot=title|play|goal|end (&seed=N) stages that scene, paints it and sets __shotReady
//   ?autotest=1        plays a whole AI-versus-AI match headlessly and sets __testResult
import { CENTRE, DIFF_KEY, MATCH, STEP, TEAMS, TITLE_DIFF } from './config.js';
import { createRandom } from './random.js';
import {
  createWorld,
  EV_CHEER,
  EV_GOAL,
  EV_KICK,
  EV_POST,
  EV_RESTART,
  EV_SAVE,
  EV_TACKLE,
  EV_WHISTLE,
  EV_WHISTLE_LONG,
} from './world.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';
import {
  clockLabel,
  createRenderer,
  SCREEN_FULLTIME,
  SCREEN_HALFTIME,
  SCREEN_PAUSED,
  SCREEN_PLAY,
  SCREEN_TITLE,
} from './render.js';
import { stageShot } from './shots.js';

/** The longest frame the loop catches up on; a longer stall (a hidden tab) is dropped. */
const MAX_FRAME = 0.25;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const autotest = params.get('autotest') === '1';
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const world = createWorld(createRandom(seed));
const renderer = createRenderer(canvas);
const audio = createAudio();

/** A small live snapshot for tests and debugging: screen, phase, score, clock, ball. */
function publishSnapshot(screen) {
  const s = world.state;
  window.__game = {
    screen,
    phase: s.phase,
    score: [...s.score],
    half: s.half,
    clock: clockLabel(s),
    clockSeconds: (s.half - 1) * 2700 + s.clockReal * MATCH.matchSecondsPerReal,
    controlled: s.controlled,
    ball: { x: s.ball.x, y: s.ball.y, owner: s.ball.owner },
  };
}

function runShot(name) {
  const scene = stageShot(name, world);
  let painted = 0;
  function paint() {
    renderer.draw(world.state, scene.screen, { difficulty: 1, muted: false });
    publishSnapshot(scene.screen);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

/** Headless proof that a match completes: AI versus AI at full speed until full time. */
function runAutotest() {
  world.startMatch(1);
  const phases = new Set();
  let steps = 0;
  const maxSteps = 60000;
  while (world.state.phase !== 'fulltime' && steps < maxSteps) {
    world.step(STEP, null, { autoAdvance: true });
    phases.add(world.state.phase);
    steps += 1;
  }
  const s = world.state;
  const finite =
    Number.isFinite(s.ball.x + s.ball.y) && s.players.every((p) => Number.isFinite(p.x + p.y + p.vx + p.vy));
  window.__testResult = {
    done: s.phase === 'fulltime',
    score: [...s.score],
    steps,
    nan: !finite,
    stuck: s.stuckEvents,
    recoveries: s.recoveries,
    phases: [...phases],
    clock: clockLabel(s),
    shots: [s.stats[0].shots, s.stats[1].shots],
  };
  renderer.draw(s, SCREEN_FULLTIME, { difficulty: 1, muted: false });
  publishSnapshot(SCREEN_FULLTIME);
}

function runGame() {
  const input = createInput(canvas, renderer.toLogical);
  let screen = SCREEN_TITLE;
  let difficulty = 1;
  try {
    const saved = Number.parseInt(window.localStorage.getItem(DIFF_KEY) ?? '1', 10);
    if (Number.isInteger(saved)) difficulty = Math.min(2, Math.max(0, saved));
  } catch {
    difficulty = 1;
  }
  let accumulator = 0;
  let last = performance.now();

  window.addEventListener('keydown', () => audio.unlock());
  window.addEventListener('pointerdown', () => audio.unlock());

  function announce(message) {
    status.textContent = message;
  }

  function scoreLine() {
    const s = world.state;
    return `${TEAMS[0].name} ${s.score[0]}, ${TEAMS[1].name} ${s.score[1]}`;
  }

  function startMatch() {
    audio.unlock();
    world.startMatch(difficulty);
    input.resetPress();
    screen = SCREEN_PLAY;
    audio.blip();
    announce(`Kick off. ${TEAMS[0].name} versus ${TEAMS[1].name}. You control the highlighted Garuda player.`);
  }

  function toTitle() {
    world.lineup();
    world.state.score = [0, 0];
    world.state.half = 1;
    world.state.clockReal = 0;
    input.resetPress();
    screen = SCREEN_TITLE;
    announce('Nusantara Street Cup. Choose a difficulty and press Enter to kick off.');
  }

  /** Turn world events into sound and spoken updates. */
  function handleEvents(events) {
    if (events & EV_GOAL) {
      audio.whistle(false);
      audio.cheer(true);
      const scorer = TEAMS[world.state.goalTeam].name;
      announce(`Goal! ${scorer} score. ${scoreLine()}.`);
    } else if (events & EV_WHISTLE_LONG) {
      audio.whistle(true);
    } else if (events & EV_WHISTLE) {
      audio.whistle(false);
    }
    if (events & EV_KICK) audio.kick(world.state.lastKickPower);
    if (events & EV_POST) audio.post();
    if (events & EV_SAVE) {
      audio.cheer(false);
      announce('Saved by the goalkeeper.');
    }
    if (events & EV_TACKLE) audio.tackle();
    if (events & EV_CHEER && !(events & EV_GOAL) && !(events & EV_SAVE)) audio.cheer(false);
    if (events & EV_RESTART) {
      audio.blip();
      announce(`${world.state.message}.`);
    }
  }

  /** Which difficulty box a title-screen click landed on, or -1. */
  function difficultyAt(click) {
    if (!click) return -1;
    const totalW = TITLE_DIFF.w * 3 + TITLE_DIFF.gap * 2;
    const x0 = CENTRE.x - totalW / 2;
    if (click.y < TITLE_DIFF.y || click.y > TITLE_DIFF.y + TITLE_DIFF.h) return -1;
    for (let i = 0; i < 3; i += 1) {
      const bx = x0 + i * (TITLE_DIFF.w + TITLE_DIFF.gap);
      if (click.x >= bx && click.x <= bx + TITLE_DIFF.w) return i;
    }
    return -1;
  }

  function setDifficulty(next) {
    difficulty = Math.min(2, Math.max(0, next));
    try {
      window.localStorage.setItem(DIFF_KEY, String(difficulty));
    } catch {
      // Storage can be off: the choice then lasts this visit only.
    }
    audio.blip();
  }

  function handleActions(actions) {
    if (actions.mute) {
      audio.setMuted(!audio.isMuted());
      announce(audio.isMuted() ? 'Sound off.' : 'Sound on.');
    }
    if (screen === SCREEN_TITLE) {
      if (actions.diffLeft) setDifficulty(difficulty - 1);
      if (actions.diffRight) setDifficulty(difficulty + 1);
      const clicked = difficultyAt(actions.click);
      if (clicked >= 0) setDifficulty(clicked);
      else if (actions.confirm) startMatch();
    } else if (screen === SCREEN_PLAY) {
      if (actions.pause) {
        screen = SCREEN_PAUSED;
        announce('Paused.');
      }
    } else if (screen === SCREEN_PAUSED) {
      if (actions.pause || actions.confirm) {
        screen = SCREEN_PLAY;
        input.resetPress();
        announce('Playing.');
      }
    } else if (screen === SCREEN_HALFTIME) {
      if (actions.confirm) {
        world.advancePhase();
        input.resetPress();
        screen = SCREEN_PLAY;
        announce(`Second half. ${scoreLine()}. Sides swapped.`);
      } else if (actions.pause) toTitle();
    } else if (screen === SCREEN_FULLTIME) {
      if (actions.confirm) startMatch();
      else if (actions.pause) toTitle();
    }
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const frameDt = Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    const actions = input.takeActions();
    handleActions(actions);

    if (screen === SCREEN_PLAY) {
      accumulator += frameDt;
      const move = input.moveVector();
      const aim = input.aim();
      // One-shot actions belong to the first simulation step of this frame only.
      let pending = {
        pass: actions.pass,
        tackle: actions.tackle,
        shotReleased: actions.shotReleased,
        shotCharge: actions.shotCharge,
      };
      while (accumulator >= STEP && screen === SCREEN_PLAY) {
        const human = {
          moveX: move.x,
          moveY: move.y,
          sprint: input.sprintHeld(),
          pass: pending.pass,
          tackle: pending.tackle,
          shotReleased: pending.shotReleased,
          shotCharge: pending.shotCharge,
          charge: input.charge(),
          aimX: aim.x,
          aimY: aim.y,
          aimActive: aim.active,
        };
        pending = { pass: false, tackle: false, shotReleased: false, shotCharge: 0 };
        const events = world.step(STEP, human, { autoAdvance: false });
        handleEvents(events);
        accumulator -= STEP;
        if (world.state.phase === 'halftime') {
          screen = SCREEN_HALFTIME;
          input.resetPress();
          announce(`Half time. ${scoreLine()}. Press Enter for the second half.`);
        } else if (world.state.phase === 'fulltime') {
          screen = SCREEN_FULLTIME;
          input.resetPress();
          const s = world.state;
          const result =
            s.score[0] === s.score[1]
              ? 'It ends level.'
              : `${TEAMS[s.score[0] > s.score[1] ? 0 : 1].name} win the cup!`;
          announce(`Full time. ${scoreLine()}. ${result} Press Enter for a rematch.`);
        }
      }
    } else if (screen === SCREEN_TITLE) {
      world.state.time += frameDt; // keep the title pulses alive without simulating
      accumulator = 0;
    } else if (screen === SCREEN_HALFTIME || screen === SCREEN_FULLTIME) {
      // Let confetti and celebrations settle behind the panels.
      world.step(STEP, null, { autoAdvance: false });
      accumulator = 0;
    } else {
      accumulator = 0;
    }

    renderer.draw(world.state, screen, { difficulty, muted: audio.isMuted() });
    publishSnapshot(screen);
  }

  // Leaving the tab pauses a running match rather than letting it play unseen.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      announce('Paused.');
    }
  });

  announce('Nusantara Street Cup, 5v5 soccer. Choose a difficulty and press Enter to kick off.');
  requestAnimationFrame(frame);
}

if (shot) runShot(shot);
else if (autotest) runAutotest();
else runGame();
