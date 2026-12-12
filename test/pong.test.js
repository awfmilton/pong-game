// Headless behaviour test for Pong.
//
// Extracts the inline <script> from index.html and runs it in a vm sandbox with
// stubbed document/window/requestAnimationFrame, then drives it with synthetic key
// and pointer events. This exists because grepping index.html for marker strings
// cannot catch positional or physics bugs -- that is how the paddles once escaped
// the court by 5px (c788043).
//
//   node test/pong.test.js                             # test the working tree
//   PONG_HTML=/tmp/live.html node test/pong.test.js    # test a deployed copy
const fs = require('fs'), vm = require('vm'), path = require('path');

const TARGET = process.env.PONG_HTML || path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(TARGET, 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) { console.error('FATAL: no inline <script> found'); process.exit(1); }
let src = m[1];

function makeGame(seed) {
  const draws = [];
  const ctx = new Proxy({}, {
    get(_, p) { return (...a) => { draws.push([String(p), ...a]); }; },
    set(_, p, v) { draws.push(['set:' + String(p), v]); return true; }
  });
  const listeners = {};
  const canvasListeners = {};
  let rafCb = null;
  let s = seed || 1;
  const rand = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;

  const canvasStub = {
    width: 800,
    height: 500,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 500 }),
    addEventListener: (t, fn) => { (canvasListeners[t] = canvasListeners[t] || []).push(fn); }
  };

  const sandbox = {
    console,
    Math: Object.assign(Object.create(Math), { random: rand }),
    document: { getElementById: () => canvasStub },
    window: { addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); } },
    requestAnimationFrame: (cb) => { rafCb = cb; return 1; }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    src + '\n;globalThis.__t={gameState,left,right,ball,update,render,resetGame,resetBall,loop,' +
    'C:{WIDTH,HEIGHT,PADDLE_W,PADDLE_H,PADDLE_SPEED,BALL_R,BALL_SPEED,WINNING_SCORE,MAX_BALL_SPEED,MAX_BOUNCE_ANGLE}};',
    sandbox
  );
  const t = sandbox.__t;
  const fire = (type, key, opts) => {
    let prevented = false;
    const ev = Object.assign({ key, repeat: false, preventDefault: () => { prevented = true; } }, opts);
    (listeners[type] || []).forEach(fn => fn(ev));
    return prevented;
  };
  const fireCanvas = (type, ev) => {
    (canvasListeners[type] || []).forEach(fn => fn(ev));
  };
  return Object.assign({}, t, {
    draws, fire, fireCanvas,
    rafPending: () => rafCb !== null,
    runFrame: (ts) => { rafCb = null; t.loop(ts); }
  });
}

let pass = 0, fail = 0;
const results = [];
function check(name, fn) {
  try { fn(); pass++; results.push(['PASS', name, '']); }
  catch (e) { fail++; results.push(['FAIL', name, e.message]); }
}
function eq(a, b, what) { if (a !== b) throw new Error(what + ': expected ' + b + ', got ' + a); }
function ok(c, what) { if (!c) throw new Error(what); }

// 1. boots into MENU and arms the rAF loop
check('boots in MENU with an armed requestAnimationFrame loop', () => {
  const g = makeGame();
  eq(g.gameState.status, 'MENU', 'status');
  ok(g.rafPending(), 'requestAnimationFrame was never called at load');
});

// 2. ENTER starts the game from MENU
check('ENTER starts game from MENU (0-0, PLAYING)', () => {
  const g = makeGame();
  g.fire('keydown', 'Enter');
  eq(g.gameState.status, 'PLAYING', 'status');
  eq(g.left.score, 0, 'left score'); eq(g.right.score, 0, 'right score');
  ok(g.ball.dx !== 0, 'ball has no horizontal velocity after start');
});

// 3. paddles move on W/S and arrows, and stop on keyup
check('W/S moves left paddle, arrows move right paddle, keyup stops them', () => {
  const g = makeGame();
  g.fire('keydown', 'Enter');
  const ly = g.left.y, ry = g.right.y;
  g.fire('keydown', 'w'); g.fire('keydown', 'ArrowDown');
  g.update();
  eq(g.left.y, ly - g.C.PADDLE_SPEED, 'left paddle up');
  eq(g.right.y, ry + g.C.PADDLE_SPEED, 'right paddle down');
  g.fire('keyup', 'w'); g.fire('keyup', 'ArrowDown');
  const ly2 = g.left.y, ry2 = g.right.y;
  g.update();
  eq(g.left.y, ly2, 'left paddle kept moving after keyup');
  eq(g.right.y, ry2, 'right paddle kept moving after keyup');
});

// 4. paddles clamp inside the court
check('paddles clamp at top and bottom edges', () => {
  const g = makeGame();
  g.fire('keydown', 'Enter');
  g.fire('keydown', 'w');
  for (let i = 0; i < 200; i++) g.update();
  ok(g.left.y >= 0, 'left paddle escaped top: y=' + g.left.y);
  g.fire('keyup', 'w'); g.fire('keydown', 's');
  for (let i = 0; i < 400; i++) g.update();
  ok(g.left.y + g.C.PADDLE_H <= g.C.HEIGHT, 'left paddle escaped bottom: y=' + g.left.y);
});

// 5. SPACE pauses and freezes the simulation; ENTER restarts from PAUSED
check('SPACE pauses (ball frozen) and unpauses, ENTER restarts from PAUSED', () => {
  const g = makeGame();
  g.fire('keydown', 'Enter');
  g.fire('keydown', ' ');
  eq(g.gameState.status, 'PAUSED', 'status');
  const x = g.ball.x, y = g.ball.y;
  for (let i = 0; i < 20; i++) g.update();
  eq(g.ball.x, x, 'ball moved while paused');
  eq(g.ball.y, y, 'ball moved while paused');
  g.fire('keydown', ' ');
  eq(g.gameState.status, 'PLAYING', 'status after unpause');
  g.update();
  ok(g.ball.x !== x, 'ball did not resume moving');
  g.left.score = 3;
  g.fire('keydown', ' ');
  eq(g.gameState.status, 'PAUSED', 'status before restart');
  g.fire('keydown', 'Enter');
  eq(g.gameState.status, 'PLAYING', 'status after restart from PAUSED');
  eq(g.left.score, 0, 'score reset after restart from PAUSED');
});

// 6. walls reflect the ball
check('ball reflects off the top and bottom walls', () => {
  const g = makeGame();
  g.fire('keydown', 'Enter');
  g.ball.x = 400; g.ball.y = 10; g.ball.dx = 1; g.ball.dy = -6;
  g.update();
  ok(g.ball.dy > 0, 'top wall did not reverse dy');
  ok(g.ball.y - g.C.BALL_R >= 0, 'ball clipped through top: y=' + g.ball.y);
  g.ball.y = g.C.HEIGHT - 10; g.ball.dy = 6;
  g.update();
  ok(g.ball.dy < 0, 'bottom wall did not reverse dy');
  ok(g.ball.y + g.C.BALL_R <= g.C.HEIGHT, 'ball clipped through bottom: y=' + g.ball.y);
});

// 7. paddle deflection + speed-up, both sides
check('left paddle deflects ball and increases speed', () => {
  const g = makeGame();
  g.fire('keydown', 'Enter');
  g.left.y = 200;                       // paddle spans 200..290, centre 245
  g.ball.y = 245; g.ball.dy = 0;
  g.ball.x = g.left.x + g.C.PADDLE_W + g.C.BALL_R + 2;
  g.ball.dx = -6; g.ball.speed = g.C.BALL_SPEED;
  g.update();
  ok(g.ball.dx > 0, 'ball not deflected rightward: dx=' + g.ball.dx);
  ok(g.ball.speed > g.C.BALL_SPEED, 'speed did not increase: ' + g.ball.speed);
  eq(g.left.score, 0, 'left score'); eq(g.right.score, 0, 'right score');
});
check('right paddle deflects ball and increases speed', () => {
  const g = makeGame();
  g.fire('keydown', 'Enter');
  g.right.y = 200;
  g.ball.y = 245; g.ball.dy = 0;
  g.ball.x = g.right.x - g.C.BALL_R - 2;
  g.ball.dx = 6; g.ball.speed = g.C.BALL_SPEED;
  g.update();
  ok(g.ball.dx < 0, 'ball not deflected leftward: dx=' + g.ball.dx);
  ok(g.ball.speed > g.C.BALL_SPEED, 'speed did not increase: ' + g.ball.speed);
});

// 7b. max-speed ball does not tunnel through either paddle
check('max-speed ball does not tunnel through paddles', () => {
  const g = makeGame();
  g.fire('keydown', 'Enter');
  g.left.y = 200;
  g.ball.y = 245; g.ball.dy = 0;
  g.ball.x = g.left.x + g.C.PADDLE_W + g.C.BALL_R + 1;
  g.ball.dx = -g.C.MAX_BALL_SPEED; g.ball.speed = g.C.MAX_BALL_SPEED;
  g.update();
  ok(g.ball.dx > 0, 'max-speed ball tunneled through left paddle: x=' + g.ball.x);

  g.right.y = 200;
  g.ball.y = 245; g.ball.dy = 0;
  g.ball.x = g.right.x - g.C.BALL_R - 1;
  g.ball.dx = g.C.MAX_BALL_SPEED; g.ball.speed = g.C.MAX_BALL_SPEED;
  g.update();
  ok(g.ball.dx < 0, 'max-speed ball tunneled through right paddle: x=' + g.ball.x);
});

// 8. angle depends on where it hits the paddle and is clamped to MAX_BOUNCE_ANGLE
check('hit position controls deflection angle and clamps to MAX_BOUNCE_ANGLE', () => {
  const mk = (relY) => {
    const g = makeGame();
    g.fire('keydown', 'Enter');
    g.left.y = 200;
    g.ball.y = 200 + relY; g.ball.dy = 0;
    g.ball.x = g.left.x + g.C.PADDLE_W + g.C.BALL_R + 2;
    g.ball.dx = -6; g.ball.speed = g.C.BALL_SPEED;
    g.update();
    return { dx: g.ball.dx, dy: g.ball.dy, maxAngle: g.C.MAX_BOUNCE_ANGLE };
  };
  const top = mk(8), mid = mk(45), bot = mk(82), extreme = mk(96);
  ok(top.dy < 0, 'top-edge hit should angle upward, dy=' + top.dy);
  ok(Math.abs(mid.dy) < 0.6, 'centre hit should be near-flat, dy=' + mid.dy);
  ok(bot.dy > 0, 'bottom-edge hit should angle downward, dy=' + bot.dy);
  const angle = Math.abs(Math.atan2(extreme.dy, extreme.dx));
  ok(angle <= extreme.maxAngle + 1e-9, 'bounce angle exceeded MAX_BOUNCE_ANGLE: ' + angle);
});

// 9. ball speed is capped
check('ball speed never exceeds MAX_BALL_SPEED', () => {
  const g = makeGame();
  g.fire('keydown', 'Enter');
  for (let i = 0; i < 100; i++) {
    g.left.y = 200; g.ball.y = 245; g.ball.dy = 0;
    g.ball.x = g.left.x + g.C.PADDLE_W + g.C.BALL_R + 2; g.ball.dx = -g.ball.speed;
    g.update();
  }
  ok(g.ball.speed <= g.C.MAX_BALL_SPEED + 1e-9, 'speed ran away: ' + g.ball.speed);
});

// 10. scoring on each side
check('missing the ball scores for the opponent and re-centres the ball', () => {
  const g = makeGame();
  g.fire('keydown', 'Enter');
  g.ball.x = 2; g.ball.y = 400; g.ball.dx = -6; g.ball.dy = 0; g.left.y = 0;
  g.update();
  eq(g.right.score, 1, 'right score after ball exits left edge');
  g.ball.x = g.C.WIDTH - 2; g.ball.y = 100; g.ball.dx = 6; g.ball.dy = 0; g.right.y = 400;
  g.update();
  eq(g.left.score, 1, 'left score after ball exits right edge');
  ok(Math.abs(g.ball.x - g.C.WIDTH / 2) < 1, 'ball not re-centred after a point: x=' + g.ball.x);
});

// 11. first to 7 wins, then ENTER restarts
check('reaching 7 ends the game, ENTER restarts it', () => {
  const g = makeGame();
  g.fire('keydown', 'Enter');
  for (let i = 0; i < 7; i++) {
    g.ball.x = 2; g.ball.y = 250; g.ball.dx = -6; g.ball.dy = 0; g.left.y = 0;
    g.update();
  }
  eq(g.right.score, 7, 'right score');
  eq(g.gameState.status, 'GAME_OVER', 'status');
  eq(g.gameState.winner, 'RIGHT', 'winner');
  const bx = g.ball.x;
  for (let i = 0; i < 10; i++) g.update();
  eq(g.ball.x, bx, 'simulation kept running after GAME_OVER');
  g.fire('keydown', 'Enter');
  eq(g.gameState.status, 'PLAYING', 'status after restart');
  eq(g.right.score, 0, 'right score after restart');
  eq(g.left.score, 0, 'left score after restart');
});

// 12. render() draws the expected elements without throwing
check('render() draws court, paddles, ball, scores and MENU overlay', () => {
  const g = makeGame();
  g.draws.length = 0;
  g.render();
  const kinds = g.draws.map(d => d[0]);
  ok(kinds.filter(k => k === 'fillRect').length >= 3, 'missing paddle/background fills');
  ok(kinds.indexOf('arc') !== -1, 'ball was never drawn');
  ok(kinds.indexOf('fillText') !== -1, 'scores were never drawn');
  ok(kinds.indexOf('stroke') !== -1, 'centre line was never drawn');
  const text = g.draws.filter(d => d[0] === 'fillText').map(d => String(d[1]));
  ok(text.indexOf('PONG') !== -1, 'MENU overlay missing, drew: ' + text.join('|'));
});

// 13. arrow keys / space must not scroll the page (including held repeats)
check('SPACE and arrow keys call preventDefault including on key repeat', () => {
  const g = makeGame();
  ok(g.fire('keydown', ' '), 'SPACE not prevented');
  ok(g.fire('keydown', 'ArrowUp'), 'ArrowUp not prevented');
  ok(g.fire('keydown', 'ArrowDown'), 'ArrowDown not prevented');
  ok(g.fire('keydown', 'ArrowUp', { repeat: true }), 'repeated ArrowUp not prevented');
  ok(g.fire('keydown', ' ', { repeat: true }), 'repeated SPACE not prevented');
  ok(!g.fire('keydown', 'w'), 'W should not be prevented');
});

// 13b. window blur clears held keys and pauses
check('window blur clears held movement keys and pauses active game', () => {
  const g = makeGame();
  g.fire('keydown', 'Enter');
  g.fire('keydown', 'w');
  g.fire('keydown', 'ArrowDown');
  g.fire('blur');
  eq(g.left.up, false, 'left.up not cleared on blur');
  eq(g.right.down, false, 'right.down not cleared on blur');
  eq(g.gameState.status, 'PAUSED', 'game not paused on blur');
});

// 13c. pointer / touch controls
check('pointer events start from MENU and drag paddles within bounds', () => {
  const g = makeGame();
  g.fireCanvas('pointerdown', { pointerId: 1, clientX: 400, clientY: 250 });
  eq(g.gameState.status, 'PLAYING', 'pointerdown did not start game from MENU');
  g.fireCanvas('pointerdown', { pointerId: 2, clientX: 100, clientY: 100 });
  eq(g.left.y, 100 - g.C.PADDLE_H / 2, 'left paddle did not move to pointer');
  g.fireCanvas('pointermove', { pointerId: 2, clientX: 100, clientY: -50 });
  eq(g.left.y, 0, 'left paddle not clamped at top via pointer');
  g.fireCanvas('pointerdown', { pointerId: 3, clientX: 700, clientY: 600 });
  eq(g.right.y, g.C.HEIGHT - g.C.PADDLE_H, 'right paddle not clamped at bottom via pointer');
  g.fireCanvas('pointerup', { pointerId: 2 });
  g.fireCanvas('pointerup', { pointerId: 3 });
});

// 14. full game played out by tracking paddles reaches a winner
check('full auto-played game reaches a winner with ball always in bounds', () => {
  const g = makeGame(7);
  g.fire('keydown', 'Enter');
  let frames = 0;
  while (g.gameState.status === 'PLAYING' && frames < 500000) {
    // Aim slightly off-center to generate angled rallies; left tracks slightly slower
    const speeds = [g.C.PADDLE_SPEED * 0.75, g.C.PADDLE_SPEED];
    const paddles = [g.left, g.right];
    for (let i = 0; i < 2; i++) {
      const p = paddles[i];
      const target = g.ball.y - g.C.PADDLE_H / 2 + (i === 0 ? 18 : -18);
      const d = Math.max(-speeds[i], Math.min(speeds[i], target - p.y));
      p.y = Math.max(0, Math.min(g.C.HEIGHT - g.C.PADDLE_H, p.y + d));
    }
    g.update();
    frames++;
    ok(g.ball.y >= -g.C.BALL_R && g.ball.y <= g.C.HEIGHT + g.C.BALL_R,
       'ball left the court vertically at frame ' + frames + ': y=' + g.ball.y);
  }
  eq(g.gameState.status, 'GAME_OVER', 'status after ' + frames + ' frames');
  ok(g.gameState.winner === 'LEFT' || g.gameState.winner === 'RIGHT', 'winner=' + g.gameState.winner);
  ok(Math.max(g.left.score, g.right.score) === 7, 'final: ' + g.left.score + '-' + g.right.score);
  console.log('    (auto-play: ' + frames + ' frames, final ' + g.left.score + '-' + g.right.score +
              ', winner ' + g.gameState.winner + ')');
});

// 15. the loop re-arms itself and skips redundant redraws while idle
check('game loop re-arms rAF every frame and avoids idle redraws', () => {
  const g = makeGame();
  g.draws.length = 0;
  g.runFrame(0);
  ok(g.rafPending(), 'loop stopped re-arming at initial frame');
  ok(g.draws.length > 0, 'initial MENU frame was not drawn');
  g.draws.length = 0;
  for (let i = 1; i <= 5; i++) {
    g.runFrame(i * 16.67);
    ok(g.rafPending(), 'loop stopped re-arming at frame ' + i);
  }
  eq(g.draws.length, 0, 'idle MENU frames should not redraw canvas');
});

// 16. fixed-timestep loop is frame-rate independent (120Hz vs 30Hz)
check('fixed-timestep loop advances identically at 120Hz and 30Hz', () => {
  const runAtHz = (hz) => {
    const g = makeGame(42);
    g.fire('keydown', 'Enter');
    g.ball.x = 400; g.ball.y = 250; g.ball.dx = 6; g.ball.dy = 0;
    const step = 1000 / hz;
    for (let i = 0; i <= hz; i++) g.runFrame(i * step); // 1 second
    return g.ball.x;
  };
  const x120 = runAtHz(120);
  const x30 = runAtHz(30);
  ok(Math.abs(x120 - x30) <= 6.01, '120Hz (' + x120 + ') vs 30Hz (' + x30 + ') diverged');
});

for (const r of results) {
  console.log((r[0] === 'PASS' ? '  ok   ' : '  FAIL ') + r[1] + (r[2] ? '  -> ' + r[2] : ''));
}
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
