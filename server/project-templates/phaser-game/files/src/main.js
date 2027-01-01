import * as Phaser from 'phaser';
import GameScene from './GameScene.js';

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: 480,
  height: 600,
  backgroundColor: '#fbf0da',
  scale: { mode: Phaser.Scale.FIT },
  physics: { default: 'arcade' },
  scene: GameScene,
});
