// Drawing only: the match state and the current screen in, pixels out. The 1280x720 field is
// scaled to fit the window and centred. The stadium (stands, crowd, banners, striped pitch,
// markings, goals and nets) never changes, so it is painted once onto an offscreen canvas and
// stamped each frame; players, ball, confetti, the scoreboard and the panels are drawn live.
//
// The whole pitch is always visible — both goals, both teams, the ball, the scoreboard and the
// clock are in every frame, which is also what the entry's screenshots show.
import { CENTRE, DIFFICULTIES, FIELD, FONT, GOAL, MATCH, PALETTE, PITCH, PLAYER, TEAMS, TITLE_DIFF } from './config.js';
import { createRandom } from './random.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_HALFTIME = 'halftime';
export const SCREEN_FULLTIME = 'fulltime';

/** The match clock as shown on the scoreboard, e.g. "2ND 63:24". */
export function clockLabel(state) {
  const total = (state.half - 1) * 2700 + state.clockReal * MATCH.matchSecondsPerReal;
  const mm = Math.floor(total / 60);
  const ss = Math.floor(total % 60);
  return `${state.half === 1 ? '1ST' : '2ND'} ${mm}:${String(ss).padStart(2, '0')}`;
}

/** Possession percentages [Garuda, Barracuda] from the accumulated possession seconds. */
export function possessionPercents(state) {
  const a = state.stats[0].possession;
  const b = state.stats[1].possession;
  if (a + b <= 0) return [50, 50];
  const pa = Math.round((a / (a + b)) * 100);
  return [pa, 100 - pa];
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const view = { scale: 1, x: 0, y: 0 };

  function resize() {
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(window.innerWidth * ratio);
    canvas.height = Math.round(window.innerHeight * ratio);
    view.scale = Math.min(canvas.width / FIELD.width, canvas.height / FIELD.height);
    view.x = (canvas.width - FIELD.width * view.scale) / 2;
    view.y = (canvas.height - FIELD.height * view.scale) / 2;
  }

  /** Convert a mouse client position to logical 1280x720 coordinates (for aiming). */
  function toLogical(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const px = (clientX - rect.left) * (canvas.width / rect.width);
    const py = (clientY - rect.top) * (canvas.height / rect.height);
    return { x: (px - view.x) / view.scale, y: (py - view.y) / view.scale };
  }

  const fonts = new Map();
  function setFont(weight, size) {
    const key = `${weight}|${size}`;
    if (!fonts.has(key)) fonts.set(key, `${weight} ${size}px ${FONT}`);
    ctx.font = fonts.get(key);
  }

  function text(value, x, y, weight, size, color, align = 'center') {
    setFont(weight, size);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(value, x, y);
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function panel(x, y, w, h) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    roundRect(x, y, w, h, 14);
    ctx.fillStyle = PALETTE.panel;
    ctx.fill();
    ctx.restore();
    roundRect(x, y, w, h, 14);
    ctx.strokeStyle = PALETTE.panelEdge;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // ---- the static stadium, painted once ------------------------------------

  function paintStadium() {
    const c = document.createElement('canvas');
    c.width = FIELD.width;
    c.height = FIELD.height;
    const g = c.getContext('2d');
    const random = createRandom(20261207);

    // Stands surround the pitch on all sides.
    g.fillStyle = PALETTE.standDark;
    g.fillRect(0, 0, FIELD.width, FIELD.height);
    g.fillStyle = PALETTE.standLight;
    g.fillRect(0, 0, FIELD.width, 10);
    g.fillRect(0, FIELD.height - 10, FIELD.width, 10);

    // Crowd: thousands of small heads in the top and bottom stands, with splashes of kit colour.
    const crowdColors = ['#8fa3c4', '#c4b49a', '#a8b8a0', '#b08a8a', '#7d8aa5', '#d8cfc0', '#0e7c86', '#e4572e', '#f2c94c'];
    function crowdBand(y0, y1) {
      for (let y = y0; y < y1; y += 10) {
        for (let x = 8; x < FIELD.width - 8; x += 10) {
          const jx = x + (random() - 0.5) * 4;
          const jy = y + (random() - 0.5) * 4;
          g.fillStyle = crowdColors[Math.floor(random() * crowdColors.length)];
          g.globalAlpha = 0.5 + random() * 0.5;
          g.beginPath();
          g.arc(jx, jy, 2.7, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.globalAlpha = 1;
    }
    crowdBand(14, PITCH.y - 26);
    crowdBand(PITCH.y + PITCH.h + 26, FIELD.height - 14);

    // Banners in the stands.
    function banner(x, y, w, h, fill, label, labelColor) {
      g.fillStyle = fill;
      g.fillRect(x, y, w, h);
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.lineWidth = 1.5;
      g.strokeRect(x, y, w, h);
      g.font = `700 19px ${FONT}`;
      g.fillStyle = labelColor;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(label, x + w / 2, y + h / 2 + 1);
    }
    banner(120, PITCH.y - 52, 300, 32, TEAMS[0].kit, 'GARUDA', '#ffffff');
    banner(FIELD.width - 420, PITCH.y - 52, 300, 32, TEAMS[1].kit, 'BARRACUDA', '#ffffff');
    banner(430, PITCH.y + PITCH.h + 22, 420, 34, '#141c2c', 'NUSANTARA STREET CUP', PALETTE.banner);

    // Pitch apron, then mowing stripes.
    g.fillStyle = PALETTE.grassEdge;
    g.fillRect(PITCH.x - 16, PITCH.y - 16, PITCH.w + 32, PITCH.h + 32);
    const stripes = 12;
    for (let i = 0; i < stripes; i += 1) {
      g.fillStyle = i % 2 === 0 ? PALETTE.grassA : PALETTE.grassB;
      g.fillRect(PITCH.x + (PITCH.w / stripes) * i, PITCH.y, PITCH.w / stripes + 1, PITCH.h);
    }

    // Markings.
    g.strokeStyle = PALETTE.line;
    g.lineWidth = 3;
    g.strokeRect(PITCH.x, PITCH.y, PITCH.w, PITCH.h);
    g.beginPath();
    g.moveTo(CENTRE.x, PITCH.y);
    g.lineTo(CENTRE.x, PITCH.y + PITCH.h);
    g.stroke();
    g.beginPath();
    g.arc(CENTRE.x, CENTRE.y, 58, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = PALETTE.line;
    g.beginPath();
    g.arc(CENTRE.x, CENTRE.y, 4, 0, Math.PI * 2);
    g.fill();

    function boxes(goalLineX, dir) {
      // Penalty box and six-yard box.
      g.strokeRect(dir > 0 ? goalLineX : goalLineX - 112, CENTRE.y - 118, 112, 236);
      g.strokeRect(dir > 0 ? goalLineX : goalLineX - 46, CENTRE.y - 62, 46, 124);
      // Penalty spot and arc.
      const spotX = goalLineX + dir * 80;
      g.beginPath();
      g.arc(spotX, CENTRE.y, 4, 0, Math.PI * 2);
      g.fill();
      const a = Math.acos(32 / 54);
      g.beginPath();
      if (dir > 0) g.arc(spotX, CENTRE.y, 54, -a, a);
      else g.arc(spotX, CENTRE.y, 54, Math.PI - a, Math.PI + a);
      g.stroke();
    }
    boxes(PITCH.x, 1);
    boxes(PITCH.x + PITCH.w, -1);

    // Corner arcs.
    const corners = [
      [PITCH.x, PITCH.y, 0],
      [PITCH.x + PITCH.w, PITCH.y, Math.PI / 2],
      [PITCH.x + PITCH.w, PITCH.y + PITCH.h, Math.PI],
      [PITCH.x, PITCH.y + PITCH.h, Math.PI * 1.5],
    ];
    for (const [cx, cy, start] of corners) {
      g.beginPath();
      g.arc(cx, cy, 13, start, start + Math.PI / 2);
      g.stroke();
    }

    // Goals: net box behind each line, a grid of netting, posts and the crossbar line.
    function goal(goalLineX, dir) {
      const x0 = dir > 0 ? goalLineX : goalLineX - GOAL.depth;
      const y0 = CENTRE.y - GOAL.mouth / 2;
      g.fillStyle = 'rgba(255,255,255,0.07)';
      g.fillRect(x0, y0, GOAL.depth, GOAL.mouth);
      g.strokeStyle = PALETTE.net;
      g.lineWidth = 1;
      for (let x = x0 + 7; x < x0 + GOAL.depth; x += 7) {
        g.beginPath();
        g.moveTo(x, y0);
        g.lineTo(x, y0 + GOAL.mouth);
        g.stroke();
      }
      for (let y = y0 + 8; y < y0 + GOAL.mouth; y += 8) {
        g.beginPath();
        g.moveTo(x0, y);
        g.lineTo(x0 + GOAL.depth, y);
        g.stroke();
      }
      g.strokeStyle = PALETTE.post;
      g.lineWidth = 3.5;
      g.beginPath();
      g.moveTo(goalLineX, y0);
      g.lineTo(goalLineX, y0 + GOAL.mouth);
      g.stroke();
      for (const py of [y0, y0 + GOAL.mouth]) {
        g.beginPath();
        g.arc(goalLineX, py, GOAL.postR, 0, Math.PI * 2);
        g.fillStyle = PALETTE.post;
        g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.35)';
        g.lineWidth = 1.2;
        g.stroke();
      }
    }
    goal(PITCH.x, -1);
    goal(PITCH.x + PITCH.w, 1);

    // Floodlight glow in the corners and a soft vignette over everything.
    for (const [fx, fy] of [[60, 40], [FIELD.width - 60, 40], [60, FIELD.height - 40], [FIELD.width - 60, FIELD.height - 40]]) {
      const grad = g.createRadialGradient(fx, fy, 10, fx, fy, 340);
      grad.addColorStop(0, 'rgba(255,246,200,0.16)');
      grad.addColorStop(1, 'rgba(255,246,200,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, FIELD.width, FIELD.height);
    }
    const vig = g.createRadialGradient(CENTRE.x, CENTRE.y, 380, CENTRE.x, CENTRE.y, 820);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.30)');
    g.fillStyle = vig;
    g.fillRect(0, 0, FIELD.width, FIELD.height);

    return c;
  }

  const stadium = paintStadium();

  // ---- players, ball, confetti ----------------------------------------------

  function drawPlayer(state, p, index) {
    const team = TEAMS[p.team];
    const bounce = p.celebrate > 0 ? -Math.abs(Math.sin(state.time * 9 + p.num * 1.7)) * 6 : 0;
    const y = p.y + bounce;

    // Shadow.
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    ctx.beginPath();
    ctx.ellipse(p.x + 3, p.y + 11, 13, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Rings first, under the body: gold for the controlled player, white for the ball carrier.
    if (index === state.controlled) {
      const pulse = 0.65 + Math.sin(state.time * 6) * 0.3;
      ctx.strokeStyle = `rgba(255,217,77,${pulse.toFixed(3)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 20, 0, Math.PI * 2);
      ctx.stroke();
      const bob = Math.sin(state.time * 5) * 2.5;
      ctx.fillStyle = PALETTE.accent;
      ctx.beginPath();
      ctx.moveTo(p.x - 7, p.y - 34 + bob);
      ctx.lineTo(p.x + 7, p.y - 34 + bob);
      ctx.lineTo(p.x, p.y - 24 + bob);
      ctx.closePath();
      ctx.fill();
    } else if (state.ball.owner === index) {
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 17, 0, Math.PI * 2);
      ctx.stroke();
    }

    const kit = p.role === 'GK' ? team.gkKit : team.kit;
    const shorts = p.role === 'GK' ? team.gkShorts : team.shorts;

    if (p.slide > 0) {
      // Sliding tackle: body stretched along the slide, legs leading.
      ctx.save();
      ctx.translate(p.x, y);
      ctx.rotate(Math.atan2(p.slideDirY, p.slideDirX));
      ctx.fillStyle = kit;
      ctx.beginPath();
      ctx.ellipse(0, 0, 19, 10.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = shorts;
      ctx.fillRect(6, -8, 10, 16);
      ctx.fillStyle = team.skin;
      ctx.beginPath();
      ctx.arc(-13, 0, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(0, 0, 19, 10.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Body: shirt circle with a shorts band across the lower half.
    ctx.beginPath();
    ctx.arc(p.x, y, PLAYER.radius, 0, Math.PI * 2);
    ctx.fillStyle = kit;
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = shorts;
    ctx.fillRect(p.x - PLAYER.radius, y + 3, PLAYER.radius * 2, PLAYER.radius);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(p.x, y, PLAYER.radius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Celebrating arms, raised either side of the head.
    if (p.celebrate > 0) {
      ctx.strokeStyle = team.skin;
      ctx.lineWidth = 3.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.x - 8, y - 6);
      ctx.lineTo(p.x - 15, y - 18);
      ctx.moveTo(p.x + 8, y - 6);
      ctx.lineTo(p.x + 15, y - 18);
      ctx.stroke();
    }

    // Head, nudged toward the facing direction, with a cap of hair.
    const hx = p.x + p.faceX * 4.5;
    const hy = y + p.faceY * 4.5 - 1;
    ctx.beginPath();
    ctx.arc(hx, hy, 5.6, 0, Math.PI * 2);
    ctx.fillStyle = team.skin;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(hx, hy, 5.6, Math.PI * 1.05, Math.PI * 1.95);
    ctx.strokeStyle = '#241a12';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Shirt number and a small facing tick.
    text(String(p.num), p.x, y + 6.5, 700, 10.5, p.team === 0 && p.role !== 'GK' ? '#ffffff' : '#ffffff');
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    const tx = p.x + p.faceX * (PLAYER.radius + 3);
    const ty = y + p.faceY * (PLAYER.radius + 3);
    ctx.arc(tx, ty, 2, 0, Math.PI * 2);
    ctx.fill();

    // Stunned: little stars circling the head.
    if (p.stun > 0) {
      ctx.fillStyle = PALETTE.accent;
      for (let i = 0; i < 3; i += 1) {
        const a = state.time * 7 + (i * Math.PI * 2) / 3;
        ctx.beginPath();
        ctx.arc(hx + Math.cos(a) * 9, hy - 6 + Math.sin(a) * 3, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawBall(state) {
    const b = state.ball;
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    ctx.beginPath();
    ctx.ellipse(b.x + 2, b.y + 5, 8, 3.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(b.x, b.y, 8, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.ball;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = PALETTE.ballMark;
    for (let i = 0; i < 5; i += 1) {
      const a = b.spin + (i * Math.PI * 2) / 5;
      ctx.beginPath();
      ctx.arc(b.x + Math.cos(a) * 4.4, b.y + Math.sin(a) * 4.4, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(b.x, b.y, 1.9, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawConfetti(state) {
    for (const c of state.confetti) {
      if (!c.active) continue;
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.globalAlpha = Math.min(1, c.life);
      ctx.fillStyle = c.color;
      ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  /** The mouse aim arrow and shot-power bar, shown while the controlled player has the ball. */
  function drawAim(state) {
    if (state.phase !== 'play' || state.ball.owner !== state.controlled) return;
    const me = state.players[state.controlled];
    if (state.aim.active) {
      const dx = state.aim.x - state.ball.x;
      const dy = state.aim.y - state.ball.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > 24) {
        const len = Math.min(d, 175);
        const ex = state.ball.x + (dx / d) * len;
        const ey = state.ball.y + (dy / d) * len;
        ctx.strokeStyle = 'rgba(255,217,77,0.9)';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([7, 6]);
        ctx.beginPath();
        ctx.moveTo(state.ball.x, state.ball.y);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        ctx.setLineDash([]);
        const a = Math.atan2(dy, dx);
        ctx.fillStyle = PALETTE.accent;
        ctx.beginPath();
        ctx.moveTo(ex + Math.cos(a) * 10, ey + Math.sin(a) * 10);
        ctx.lineTo(ex + Math.cos(a + 2.5) * 8, ey + Math.sin(a + 2.5) * 8);
        ctx.lineTo(ex + Math.cos(a - 2.5) * 8, ey + Math.sin(a - 2.5) * 8);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,217,77,0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(state.aim.x, state.aim.y, 7, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (state.charge > 0) {
      const w = 52;
      const x = me.x - w / 2;
      const y = me.y - 44;
      roundRect(x, y, w, 8, 4);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fill();
      const hue = 120 - state.charge * 120;
      roundRect(x + 1.5, y + 1.5, (w - 3) * state.charge, 5, 2.5);
      ctx.fillStyle = `hsl(${hue}, 85%, 55%)`;
      ctx.fill();
      text('SHOT', me.x, y - 8, 700, 9.5, PALETTE.accent);
    }
  }

  // ---- HUD ---------------------------------------------------------------------

  function drawScoreboard(state, screen, ui) {
    const w = 500;
    const x = CENTRE.x - w / 2;
    const y = 10;
    panel(x, y, w, 52);
    // Team chips and the score.
    roundRect(x + 12, y + 11, 62, 30, 7);
    ctx.fillStyle = TEAMS[0].kit;
    ctx.fill();
    text(TEAMS[0].abbr, x + 43, y + 27, 800, 18, '#ffffff');
    text(`${state.score[0]} – ${state.score[1]}`, x + 140, y + 27, 800, 30, PALETTE.text);
    roundRect(x + 196, y + 11, 62, 30, 7);
    ctx.fillStyle = TEAMS[1].kit;
    ctx.fill();
    text(TEAMS[1].abbr, x + 227, y + 27, 800, 18, '#ffffff');
    // Clock.
    ctx.strokeStyle = PALETTE.panelEdge;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + 276, y + 10);
    ctx.lineTo(x + 276, y + 42);
    ctx.stroke();
    text(clockLabel(state), x + 388, y + 27, 800, 25, PALETTE.accent);
    if (ui.muted) text('MUTED', FIELD.width - 58, 26, 700, 13, PALETTE.muted);

    // Possession and shots, on a small pill under the scoreboard (hidden on the title
    // screen, where the title panel sits).
    if (screen === SCREEN_TITLE) return;
    const [pa, pb] = possessionPercents(state);
    const label = `Possession  ${pa}% – ${pb}%      Shots  ${state.stats[0].shots} – ${state.stats[1].shots}`;
    setFont(600, 14);
    const tw = ctx.measureText(label).width + 30;
    roundRect(CENTRE.x - tw / 2, y + 58, tw, 24, 12);
    ctx.fillStyle = 'rgba(10,14,22,0.62)';
    ctx.fill();
    text(label, CENTRE.x, y + 71, 600, 14, PALETTE.text);
  }

  function drawStamina(state) {
    const me = state.players[state.controlled];
    const x = 24;
    const y = FIELD.height - 60;
    text(`STAMINA · No.${me.num}`, x, y - 10, 700, 11.5, PALETTE.muted, 'left');
    roundRect(x, y, 176, 11, 5.5);
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fill();
    const value = Math.max(0, Math.min(1, me.stamina));
    roundRect(x + 1.5, y + 1.5, 173 * value, 8, 4);
    ctx.fillStyle = me.exhausted ? PALETTE.bad : value > 0.35 ? PALETTE.good : PALETTE.accent;
    ctx.fill();
    if (state.charge > 0) {
      const bw = 230;
      const bx = CENTRE.x - bw / 2;
      const by = FIELD.height - 60;
      text('SHOT POWER', CENTRE.x, by - 10, 700, 11.5, PALETTE.muted);
      roundRect(bx, by, bw, 11, 5.5);
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fill();
      roundRect(bx + 1.5, by + 1.5, (bw - 3) * state.charge, 8, 4);
      ctx.fillStyle = `hsl(${120 - state.charge * 120}, 85%, 55%)`;
      ctx.fill();
    }
  }

  function drawFooter() {
    ctx.fillStyle = 'rgba(5,8,13,0.55)';
    ctx.fillRect(0, FIELD.height - 30, FIELD.width, 30);
    text(
      'WASD / Arrows — move    SHIFT — sprint    SPACE tap — pass · hold — shoot    X — tackle    Mouse — aim    P — pause    M — mute',
      CENTRE.x,
      FIELD.height - 15,
      600,
      13.5,
      PALETTE.muted,
    );
  }

  function drawBanners(state) {
    if (state.phase === 'goal') {
      const elapsed = MATCH.goalSeconds - state.phaseTimer;
      const pop = Math.min(1, elapsed * 3.2);
      const size = 62 + pop * 42;
      ctx.save();
      ctx.translate(CENTRE.x, CENTRE.y - 66);
      ctx.scale(pop, pop);
      setFont(900, size);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 10;
      ctx.strokeStyle = 'rgba(10,14,22,0.85)';
      ctx.strokeText('GOAL!', 0, 0);
      ctx.fillStyle = PALETTE.accent;
      ctx.fillText('GOAL!', 0, 0);
      ctx.restore();
      const scorer = TEAMS[state.goalTeam];
      text(`${scorer.name.toUpperCase()} SCORE!`, CENTRE.x, CENTRE.y - 6, 800, 30, scorer.kit === TEAMS[0].kit ? '#7fe3ea' : '#ffb59d');
      text(`${TEAMS[0].abbr} ${state.score[0]} – ${state.score[1]} ${TEAMS[1].abbr}`, CENTRE.x, CENTRE.y + 30, 700, 22, PALETTE.text);
      return;
    }
    if (state.messageTimer > 0 && state.message) {
      setFont(700, 19);
      const tw = ctx.measureText(state.message).width + 36;
      roundRect(CENTRE.x - tw / 2, 96, tw, 32, 16);
      ctx.fillStyle = 'rgba(10,14,22,0.72)';
      ctx.fill();
      ctx.strokeStyle = PALETTE.panelEdge;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      text(state.message, CENTRE.x, 113, 700, 19, PALETTE.text);
    }
  }

  // ---- panels --------------------------------------------------------------------

  function statsRows(state) {
    const [pa, pb] = possessionPercents(state);
    return [
      ['Goals', state.score[0], state.score[1]],
      ['Shots', state.stats[0].shots, state.stats[1].shots],
      ['On target', state.stats[0].onTarget, state.stats[1].onTarget],
      ['Possession', `${pa}%`, `${pb}%`],
      ['Passes', state.stats[0].passes, state.stats[1].passes],
      ['Tackles', state.stats[0].tackles, state.stats[1].tackles],
    ];
  }

  function drawStatsTable(state, x, y, w) {
    const colA = x + w * 0.62;
    const colB = x + w * 0.84;
    text(TEAMS[0].abbr, colA, y, 800, 17, '#7fe3ea');
    text(TEAMS[1].abbr, colB, y, 800, 17, '#ffb59d');
    const rows = statsRows(state);
    for (let i = 0; i < rows.length; i += 1) {
      const ry = y + 30 + i * 27;
      if (i % 2 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(x + 14, ry - 12, w - 28, 24);
      }
      text(rows[i][0], x + 30, ry, 600, 16, PALETTE.muted, 'left');
      text(String(rows[i][1]), colA, ry, 700, 17, PALETTE.text);
      text(String(rows[i][2]), colB, ry, 700, 17, PALETTE.text);
    }
    return y + 30 + rows.length * 27;
  }

  function drawTitle(state, ui) {
    // Top panel: title, subtitle, difficulty choice.
    panel(240, 64, 800, 152);
    text('NUSANTARA STREET CUP', CENTRE.x, 104, 900, 44, PALETTE.text);
    text('5v5 SOCCER · GARUDA vs BARRACUDA', CENTRE.x, 136, 700, 17, PALETTE.accent);
    const totalW = TITLE_DIFF.w * 3 + TITLE_DIFF.gap * 2;
    const x0 = CENTRE.x - totalW / 2;
    const notes = ['Relaxed', 'Balanced', 'Ruthless'];
    for (let i = 0; i < 3; i += 1) {
      const bx = x0 + i * (TITLE_DIFF.w + TITLE_DIFF.gap);
      const selected = i === ui.difficulty;
      roundRect(bx, TITLE_DIFF.y, TITLE_DIFF.w, TITLE_DIFF.h, 9);
      ctx.fillStyle = selected ? PALETTE.accent : 'rgba(255,255,255,0.07)';
      ctx.fill();
      if (!selected) {
        ctx.strokeStyle = PALETTE.panelEdge;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      text(DIFFICULTIES[i].name.toUpperCase(), bx + TITLE_DIFF.w / 2, TITLE_DIFF.y + 17, 800, 17, selected ? '#1c1c22' : PALETTE.text);
      text(notes[i], bx + TITLE_DIFF.w / 2, TITLE_DIFF.y + 34, 600, 11.5, selected ? '#4a4230' : PALETTE.muted);
    }
    text('◀ ▶ choose difficulty', CENTRE.x, 208, 600, 12, PALETTE.muted);

    // Bottom panel: controls and the kick-off prompt. The lined-up teams stay visible between.
    panel(240, 516, 800, 162);
    text('HOW TO PLAY', 268, 540, 800, 16, PALETTE.accent, 'left');
    const col1 = ['Move — WASD / Arrow keys', 'Sprint — SHIFT (mind your stamina)', 'Pass — tap SPACE or click'];
    const col2 = ['Shoot — hold SPACE / click, release to fire', 'Tackle — X when defending', 'Aim — mouse · Pause P · Mute M'];
    for (let i = 0; i < 3; i += 1) {
      text(col1[i], 268, 566 + i * 22, 600, 14.5, PALETTE.text, 'left');
      text(col2[i], 660, 566 + i * 22, 600, 14.5, PALETTE.text, 'left');
    }
    text('Two halves · throw-ins, corners & goal kicks · no offside — street rules', CENTRE.x, 636, 600, 13, PALETTE.muted);
    const pulse = 0.72 + Math.sin(state.time * 3.4) * 0.28;
    ctx.save();
    ctx.globalAlpha = pulse;
    text('Press ENTER to kick off', CENTRE.x, 662, 800, 21, PALETTE.accent);
    ctx.restore();
  }

  function drawHalftime(state) {
    panel(340, 172, 600, 376);
    text('HALF TIME', CENTRE.x, 222, 900, 40, PALETTE.text);
    text(`${TEAMS[0].name}  ${state.score[0]} – ${state.score[1]}  ${TEAMS[1].name}`, CENTRE.x, 264, 800, 27, PALETTE.accent);
    const endY = drawStatsTable(state, 340, 300, 600);
    text('Sides swap for the second half.', CENTRE.x, endY + 16, 600, 14.5, PALETTE.muted);
    text('Press ENTER for the second half', CENTRE.x, 516, 800, 20, PALETTE.accent);
  }

  function drawFulltime(state) {
    panel(320, 150, 640, 420);
    text('FULL TIME', CENTRE.x, 200, 900, 42, PALETTE.text);
    text(`${TEAMS[0].name}  ${state.score[0]} – ${state.score[1]}  ${TEAMS[1].name}`, CENTRE.x, 246, 800, 30, PALETTE.text);
    const winner = state.score[0] === state.score[1] ? -1 : state.score[0] > state.score[1] ? 0 : 1;
    const bannerText = winner < 0 ? 'IT ENDS LEVEL' : `${TEAMS[winner].name.toUpperCase()} WIN THE CUP!`;
    roundRect(CENTRE.x - 190, 268, 380, 38, 19);
    ctx.fillStyle = winner === 1 ? TEAMS[1].kit : PALETTE.accent;
    ctx.fill();
    text(bannerText, CENTRE.x, 288, 800, 20, winner === 1 ? '#ffffff' : '#1c1c22');
    drawStatsTable(state, 320, 332, 640);
    text('Press ENTER for a rematch', CENTRE.x, 538, 800, 20, PALETTE.accent);
  }

  function drawPaused() {
    panel(430, 262, 420, 196);
    text('Paused', CENTRE.x, 318, 900, 38, PALETTE.text);
    text('The match waits for you.', CENTRE.x, 356, 600, 16, PALETTE.muted);
    text('Press P to resume', CENTRE.x, 406, 800, 20, PALETTE.accent);
  }

  // ---- the frame -------------------------------------------------------------------

  /** Paint one frame: stadium, aim, players back-to-front, ball, confetti, HUD, panels. */
  function draw(state, screen, ui) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PALETTE.backdrop;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    ctx.drawImage(stadium, 0, 0);

    drawAim(state);
    const order = state.players.map((p, i) => i).sort((a, b) => state.players[a].y - state.players[b].y);
    for (const i of order) drawPlayer(state, state.players[i], i);
    drawBall(state);
    drawConfetti(state);

    drawScoreboard(state, screen, ui);
    if (screen === SCREEN_PLAY || screen === SCREEN_PAUSED) drawStamina(state);
    drawFooter();
    if (screen === SCREEN_PLAY || screen === SCREEN_PAUSED) drawBanners(state);

    if (screen === SCREEN_TITLE) drawTitle(state, ui);
    else if (screen === SCREEN_PAUSED) drawPaused();
    else if (screen === SCREEN_HALFTIME) drawHalftime(state);
    else if (screen === SCREEN_FULLTIME) drawFulltime(state);
  }

  resize();
  window.addEventListener('resize', resize);
  return { draw, toLogical };
}
