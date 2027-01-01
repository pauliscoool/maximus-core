// Change these first.
const SPEED = 330; // ball, in pixels per second
const PADDLE_WIDTH = 96;
const COLOURS = ['#e4674a', '#eaa23e', '#e9cf5b', '#6fb58a', '#5e9fd0']; // one row each

const canvas = document.querySelector('#game');
const ctx = canvas.getContext('2d');
const { width, height } = canvas;
const keys = new Set();

const paddle = { x: width / 2 - PADDLE_WIDTH / 2, y: height - 34, w: PADDLE_WIDTH, h: 12 };
const ball = { x: 0, y: 0, r: 8, vx: 0, vy: 0 };
let bricks, score, lives, state; // state: 'ready', 'playing' or 'over'

function reset() {
  score = 0;
  lives = 3;
  buildWall();
  serve();
}

function buildWall() {
  bricks = COLOURS.flatMap((colour, row) =>
    Array.from({ length: 8 }, (_, col) => ({ x: 12 + col * 57.5, y: 60 + row * 26, w: 53, h: 20, colour })),
  );
}

function serve() {
  state = 'ready';
  ball.vx = ball.vy = 0;
}

function launch() {
  if (state === 'over') return reset();
  if (state !== 'ready') return;
  state = 'playing';
  const angle = (Math.random() - 0.5) * 1.2;
  ball.vx = SPEED * Math.sin(angle);
  ball.vy = -SPEED * Math.cos(angle);
}

const hits = (box) =>
  ball.x + ball.r > box.x && ball.x - ball.r < box.x + box.w &&
  ball.y + ball.r > box.y && ball.y - ball.r < box.y + box.h;

function update(dt) {
  const direction =
    (keys.has('arrowright') || keys.has('d') ? 1 : 0) - (keys.has('arrowleft') || keys.has('a') ? 1 : 0);
  movePaddle(paddle.x + direction * 460 * dt);

  if (state !== 'playing') {
    ball.x = paddle.x + paddle.w / 2;
    ball.y = paddle.y - ball.r - 1;
    return;
  }

  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  // Walls: always send the ball back into the play area.
  if (ball.x < ball.r) ball.vx = Math.abs(ball.vx);
  if (ball.x > width - ball.r) ball.vx = -Math.abs(ball.vx);
  if (ball.y < ball.r) ball.vy = Math.abs(ball.vy);

  if (ball.vy > 0 && hits(paddle)) {
    // Where it lands on the paddle decides the angle it leaves at.
    const offset = (ball.x - (paddle.x + paddle.w / 2)) / (paddle.w / 2);
    const angle = Math.max(-1, Math.min(1, offset)) * 1.05;
    ball.vx = SPEED * Math.sin(angle);
    ball.vy = -SPEED * Math.cos(angle);
  }

  const brick = bricks.find(hits);
  if (brick) {
    bricks.splice(bricks.indexOf(brick), 1);
    score += 10;
    const fromSide = ball.x < brick.x || ball.x > brick.x + brick.w;
    if (fromSide) ball.vx *= -1;
    else ball.vy *= -1;
    if (bricks.length === 0) {
      buildWall();
      serve();
    }
  }

  if (ball.y > height + ball.r) {
    lives -= 1;
    serve();
    if (lives === 0) state = 'over';
  }
}

function draw() {
  ctx.clearRect(0, 0, width, height);

  for (const brick of bricks) {
    ctx.fillStyle = brick.colour;
    ctx.fillRect(brick.x, brick.y, brick.w, brick.h);
  }

  ctx.fillStyle = '#f4efe4';
  ctx.fillRect(paddle.x, paddle.y, paddle.w, paddle.h);
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '600 18px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`Score ${score}`, 14, 30);
  ctx.textAlign = 'right';
  ctx.fillText(`Lives ${lives}`, width - 14, 30);

  ctx.textAlign = 'center';
  if (state === 'ready') ctx.fillText('Press Space or tap to launch', width / 2, height / 2 + 60);
  if (state === 'over') ctx.fillText('Game over. Space or tap to play again', width / 2, height / 2 + 60);
}

function movePaddle(x) {
  paddle.x = Math.max(0, Math.min(width - paddle.w, x));
}

// Turns a finger or mouse position into canvas pixels.
function follow(event) {
  const box = canvas.getBoundingClientRect();
  movePaddle(((event.clientX - box.left) / box.width) * width - paddle.w / 2);
}

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (key === ' ' || key.startsWith('arrow')) event.preventDefault();
  if (key === ' ' && !event.repeat) launch();
  keys.add(key);
});
window.addEventListener('keyup', (event) => keys.delete(event.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());
canvas.addEventListener('pointerdown', (event) => {
  follow(event);
  launch();
});
canvas.addEventListener('pointermove', follow);

let last = performance.now();
function frame(now) {
  // The cap stops the ball jumping through things after the tab was hidden.
  update(Math.min((now - last) / 1000, 1 / 60));
  last = now;
  draw();
  requestAnimationFrame(frame);
}

reset();
requestAnimationFrame(frame);
