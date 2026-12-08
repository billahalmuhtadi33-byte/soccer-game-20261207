// Keyboard and mouse input for the human player.
//
// Held keys give a movement vector (WASD / arrows) and sprint (Shift). The shoot button is
// Space or the left mouse button: a quick tap is a pass, holding it charges a shot and
// releasing fires it, so the input layer times the press and reports three things — `pass`
// (tapped), `charging` with a 0..1 `charge` while held, and `shotReleased` with the charge it
// reached. X (or K) tackles. The mouse position is the aim point for passes and shots; a small
// aim arrow is drawn toward it. One-shot presses (confirm, pause, mute, difficulty left/right,
// tackles, taps) are queued and taken once by the loop, so a press between two frames is never
// lost and never counted twice.
import { BALL } from './config.js';

const UP = new Set(['ArrowUp', 'KeyW']);
const DOWN = new Set(['ArrowDown', 'KeyS']);
const LEFT = new Set(['ArrowLeft', 'KeyA']);
const RIGHT = new Set(['ArrowRight', 'KeyD']);
const SPRINT = new Set(['ShiftLeft', 'ShiftRight']);
const TACKLE = new Set(['KeyX', 'KeyK']);

/**
 * `toLogical(clientX, clientY)` converts a mouse position to logical 1280x720 coordinates; the
 * renderer owns the canvas transform, so it supplies the conversion.
 */
export function createInput(canvas, toLogical) {
  const held = { up: false, down: false, left: false, right: false, sprint: false };
  const mouse = { x: 640, y: 360, active: false, down: false };

  // One-shot queue, drained by takeActions().
  const queue = {
    confirm: false,
    pause: false,
    mute: false,
    tackle: false,
    pass: false,
    shotReleased: false,
    shotCharge: 0,
    diffLeft: false,
    diffRight: false,
    click: null, // {x, y} in logical coordinates, for title-screen buttons
  };

  // Shoot-button timing: when the current press began, and whether it has become a charge.
  let pressStart = 0;
  let pressHeld = false;

  function pressBegin(now) {
    if (pressHeld) return;
    pressHeld = true;
    pressStart = now;
  }

  function pressEnd(now) {
    if (!pressHeld) return;
    pressHeld = false;
    const heldSeconds = (now - pressStart) / 1000;
    if (heldSeconds < BALL.tapSeconds) {
      queue.pass = true;
    } else {
      queue.shotReleased = true;
      queue.shotCharge = Math.min(1, heldSeconds / BALL.chargeSeconds);
    }
  }

  /** Current charge 0..1 while the button is held past the tap threshold; 0 otherwise. */
  function charge() {
    if (!pressHeld) return 0;
    const heldSeconds = (performance.now() - pressStart) / 1000;
    if (heldSeconds < BALL.tapSeconds) return 0;
    return Math.min(1, heldSeconds / BALL.chargeSeconds);
  }

  window.addEventListener('keydown', (event) => {
    const code = event.code;
    if (UP.has(code)) held.up = true;
    else if (DOWN.has(code)) held.down = true;
    else if (LEFT.has(code)) {
      held.left = true;
      if (!event.repeat) queue.diffLeft = true;
    } else if (RIGHT.has(code)) {
      held.right = true;
      if (!event.repeat) queue.diffRight = true;
    } else if (SPRINT.has(code)) held.sprint = true;
    else if (code === 'Space') {
      if (!event.repeat) pressBegin(performance.now());
    } else if (TACKLE.has(code)) {
      if (!event.repeat) queue.tackle = true;
    } else if (code === 'Enter') {
      if (!event.repeat) queue.confirm = true;
    } else if (code === 'KeyP' || code === 'Escape') {
      if (!event.repeat) queue.pause = true;
    } else if (code === 'KeyM') {
      if (!event.repeat) queue.mute = true;
    } else return;
    event.preventDefault();
  });

  window.addEventListener('keyup', (event) => {
    const code = event.code;
    if (UP.has(code)) held.up = false;
    else if (DOWN.has(code)) held.down = false;
    else if (LEFT.has(code)) held.left = false;
    else if (RIGHT.has(code)) held.right = false;
    else if (SPRINT.has(code)) held.sprint = false;
    else if (code === 'Space') pressEnd(performance.now());
  });

  canvas.addEventListener('pointermove', (event) => {
    const point = toLogical(event.clientX, event.clientY);
    mouse.x = point.x;
    mouse.y = point.y;
    mouse.active = true;
  });

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const point = toLogical(event.clientX, event.clientY);
    mouse.x = point.x;
    mouse.y = point.y;
    mouse.active = true;
    mouse.down = true;
    queue.click = { x: point.x, y: point.y };
    queue.confirm = true; // a click also confirms on menu screens; play screens ignore it
    pressBegin(performance.now());
    event.preventDefault();
  });

  window.addEventListener('pointerup', (event) => {
    if (event.button !== 0) return;
    mouse.down = false;
    pressEnd(performance.now());
  });

  // A key released while the tab is hidden never sends keyup: let go of everything on blur.
  window.addEventListener('blur', () => {
    held.up = held.down = held.left = held.right = held.sprint = false;
    mouse.down = false;
    pressHeld = false;
  });

  return {
    /** Movement direction from the held keys, normalised; {0,0} when still. */
    moveVector() {
      let x = (held.right ? 1 : 0) - (held.left ? 1 : 0);
      let y = (held.down ? 1 : 0) - (held.up ? 1 : 0);
      if (x !== 0 && y !== 0) {
        x *= Math.SQRT1_2;
        y *= Math.SQRT1_2;
      }
      return { x, y };
    },
    sprintHeld() {
      return held.sprint;
    },
    /** Mouse aim point in logical coordinates; `active` once the mouse has moved. */
    aim() {
      return mouse;
    },
    charge,
    charging() {
      return charge() > 0;
    },
    /** Forget any in-progress press (used when a screen changes under the player's finger). */
    resetPress() {
      pressHeld = false;
      queue.pass = false;
      queue.shotReleased = false;
      queue.shotCharge = 0;
    },
    /** The one-shot presses since the last call; reading them clears the queue. */
    takeActions() {
      const taken = { ...queue };
      queue.confirm = queue.pause = queue.mute = queue.tackle = false;
      queue.pass = queue.shotReleased = false;
      queue.shotCharge = 0;
      queue.diffLeft = queue.diffRight = false;
      queue.click = null;
      return taken;
    },
  };
}
