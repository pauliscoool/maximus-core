import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#a9c4d6');

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
camera.position.set(5, 4, 7);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; // Keeps gliding a little after you let go.

scene.add(new THREE.HemisphereLight('#ffffff', '#5a6a55', 2));
const sun = new THREE.DirectionalLight('#fff4de', 2);
sun.position.set(4, 8, 3);
sun.castShadow = true;
scene.add(sun);

function add(geometry, colour, x, y, z) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: colour, flatShading: true }));
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

// Change these first: shapes, colours and positions.
add(new THREE.CylinderGeometry(3, 3.4, 0.6, 48), '#7c9a6b', 0, -1.5, 0);
const knot = add(new THREE.TorusKnotGeometry(0.8, 0.26, 128, 16), '#e0704a', 0, 0.4, 0);
add(new THREE.BoxGeometry(0.9, 0.9, 0.9), '#f2c14e', -1.9, -0.75, 0.6);
add(new THREE.IcosahedronGeometry(0.6), '#3f6f8f', 1.8, -0.6, -0.8);

function resize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);
resize();

const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
const timer = new THREE.Timer();

// Runs once for every frame on screen.
renderer.setAnimationLoop((time) => {
  timer.update(time);
  if (!calm.matches) knot.rotation.y += timer.getDelta() * 0.6;
  controls.update();
  renderer.render(scene, camera);
});
