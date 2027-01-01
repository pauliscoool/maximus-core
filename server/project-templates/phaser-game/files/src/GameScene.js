import * as Phaser from 'phaser';

// Change these first.
const PLAYER_SPEED = 380;
const DROP_EVERY_MS = 650;
const ROCK_CHANCE = 0.3;

export default class GameScene extends Phaser.Scene {
  constructor() {
    super('game');
  }

  create() {
    this.score = 0;
    this.lives = 3;

    this.player = this.add.rectangle(240, 560, 90, 22, 0x6b4a2b);
    this.physics.add.existing(this.player);
    this.player.body.setCollideWorldBounds(true);

    this.falling = this.physics.add.group();
    this.physics.add.overlap(this.player, this.falling, (_player, item) => this.caught(item));

    const style = { fontFamily: 'system-ui, sans-serif', fontSize: '20px', color: '#3b2a1a' };
    this.label = this.add.text(16, 14, '', style);
    this.showScore();

    this.keys = this.input.keyboard.createCursorKeys();
    this.timer = this.time.addEvent({ delay: DROP_EVERY_MS, loop: true, callback: () => this.drop() });
  }

  drop() {
    const rock = Math.random() < ROCK_CHANCE;
    const x = Phaser.Math.Between(20, 460);
    // Plain shapes, so the game needs no image files.
    const item = rock
      ? this.add.rectangle(x, -20, 30, 30, 0x5d6168)
      : this.add.circle(x, -20, 14, Phaser.Math.RND.pick([0xd9482f, 0xe8902c, 0x7a9a32]));
    item.rock = rock;
    this.falling.add(item);
    item.body.setVelocityY(Phaser.Math.Between(170, 260) + this.score * 2);
  }

  caught(item) {
    if (item.rock) this.lives -= 1;
    else this.score += 1;
    item.destroy();
    this.showScore();
    if (this.lives === 0) this.gameOver();
  }

  showScore() {
    this.label.setText(`Fruit ${this.score}    Lives ${this.lives}`);
  }

  gameOver() {
    this.physics.pause();
    this.timer.remove();
    this.add
      .text(240, 280, 'Game over\nSpace or tap to play again', {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '24px',
        color: '#3b2a1a',
        align: 'center',
      })
      .setOrigin(0.5);

    // A short wait so the key you were holding does not restart at once.
    this.time.delayedCall(500, () => {
      this.input.once('pointerdown', () => this.scene.restart());
      this.input.keyboard.once('keydown-SPACE', () => this.scene.restart());
    });
  }

  update() {
    const pointer = this.input.activePointer;
    let speed = 0;
    if (this.keys.left.isDown) speed = -PLAYER_SPEED;
    else if (this.keys.right.isDown) speed = PLAYER_SPEED;
    else if (pointer.isDown && Math.abs(pointer.x - this.player.x) > 8) {
      speed = Math.sign(pointer.x - this.player.x) * PLAYER_SPEED;
    }
    this.player.body.setVelocityX(this.physics.world.isPaused ? 0 : speed);

    // Remove what fell past the bottom.
    for (const item of [...this.falling.getChildren()]) {
      if (item.y > 640) item.destroy();
    }
  }
}
