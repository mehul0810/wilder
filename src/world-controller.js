/**
 * Interactive open-world camera controller supporting:
 * - cinematic: looping spline flyover showcasing water, forests, and alpine peaks
 * - fly: unrestricted 3D camera (WASD/Arrows, Space/E up, Q/C down, Shift sprint, drag look)
 * - walk: terrain-following first-person explorer with gentle stride bob
 */

import { CinematicCamera } from './cinematic-camera.js';
import { InputManager } from './input.js';
import { sampleHeight } from './noise.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function createWorldCinematic(worldConfig) {
  const water = worldConfig.waterLevel ?? 0;
  const pt = (x, z, clearance) => [x, Math.max(water + 6, sampleHeight(x, z, worldConfig)) + clearance, z];
  return new CinematicCamera(
    [
      // Launch vista: elevated ridge overlooking glacial lake straight toward the towering snow-capped wall.
      { time: 0, position: [-18, Math.max(water + 24, sampleHeight(-18, 108, worldConfig) + 12), 108], target: [2, 18, -170], fov: 50 },
      { time: 11, position: [52, Math.max(water + 22, sampleHeight(52, 68, worldConfig) + 11), 68], target: [-28, 16, -155], fov: 48 },
      { time: 23, position: [74, Math.max(water + 30, sampleHeight(74, -22, worldConfig) + 16), -22], target: [-45, 22, -165], fov: 48 },
      { time: 35, position: [-58, Math.max(water + 28, sampleHeight(-58, -18, worldConfig) + 14), -18], target: [34, 18, -160], fov: 50 },
      { time: 46, position: [-78, Math.max(water + 26, sampleHeight(-78, 66, worldConfig) + 12), 66], target: [16, 16, -125], fov: 50 },
      { time: 56, position: [-18, Math.max(water + 24, sampleHeight(-18, 108, worldConfig) + 12), 108], target: [2, 18, -170], fov: 50 },
    ],
    { loop: true },
  ).play();
}

export class WorldCameraController {
  constructor(canvas, worldConfig, { mode = 'cinematic', onModeChange = null } = {}) {
    this.canvas = canvas;
    this.worldConfig = worldConfig;
    this.mode = mode;
    this.onModeChange = onModeChange;
    this.cinematic = createWorldCinematic(worldConfig);
    this.input = new InputManager()
      .bind('forward', ['w', 'arrowup'])
      .bind('back', ['s', 'arrowdown'])
      .bind('left', ['a', 'arrowleft'])
      .bind('right', ['d', 'arrowright'])
      .bind('up', [' ', 'e'])
      .bind('down', ['q', 'c'])
      .bind('sprint', ['shift']);

    this.position = [...this.cinematic.pose.position];
    this.target = [...this.cinematic.pose.target];
    this.fov = this.cinematic.pose.fov;
    this.yaw = -Math.PI * 0.42;
    this.pitch = -0.14;
    this.speed = 26;
    this.eyeHeight = 2.6;
    this.walkPhase = 0;
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.syncAnglesFromTarget();

    this.onPointerDown = (e) => {
      if (e.button !== 0) return;
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      if (this.mode === 'cinematic') this.setMode('fly');
    };
    this.onPointerMove = (e) => {
      if (!this.dragging && document.pointerLockElement !== this.canvas) return;
      const dx = document.pointerLockElement === this.canvas ? e.movementX : e.clientX - this.lastX;
      const dy = document.pointerLockElement === this.canvas ? e.movementY : e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.yaw -= dx * 0.0042;
      this.pitch = clamp(this.pitch - dy * 0.0038, -1.42, 1.42);
    };
    this.onPointerUp = () => {
      this.dragging = false;
    };
    this.onWheel = (e) => {
      e.preventDefault();
      this.speed = clamp(this.speed * (e.deltaY > 0 ? 0.88 : 1.14), 6, 95);
    };

    canvas?.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    canvas?.addEventListener('wheel', this.onWheel, { passive: false });
  }

  get pose() {
    return {
      position: this.position,
      target: this.target,
      fov: this.fov,
    };
  }

  syncAnglesFromTarget() {
    const dx = this.target[0] - this.position[0];
    const dy = this.target[1] - this.position[1];
    const dz = this.target[2] - this.position[2];
    const horiz = Math.hypot(dx, dz) || 1;
    this.yaw = Math.atan2(-dx, -dz);
    this.pitch = clamp(Math.atan2(dy, horiz), -1.42, 1.42);
  }

  setWorldConfig(config) {
    this.worldConfig = config;
    this.cinematic = createWorldCinematic(config);
    if (this.mode === 'cinematic') {
      const p = this.cinematic.pose;
      this.position = [...p.position];
      this.target = [...p.target];
      this.fov = p.fov;
      this.syncAnglesFromTarget();
    }
  }

  setMode(mode) {
    if (mode === this.mode) return;
    if (this.mode === 'cinematic') {
      this.syncAnglesFromTarget();
    }
    this.mode = mode;
    if (mode === 'cinematic') {
      this.cinematic.play();
    } else if (mode === 'walk') {
      const floor = Math.max(this.worldConfig.waterLevel ?? 0, sampleHeight(this.position[0], this.position[2], this.worldConfig));
      this.position[1] = floor + this.eyeHeight;
      this.fov = 60;
    } else {
      this.fov = 56;
    }
    this.onModeChange?.(mode);
  }

  update(dt) {
    const moveZ = this.input.axis('forward', 'back');
    const moveX = this.input.axis('right', 'left');
    const moveY = this.input.axis('up', 'down');

    if (this.mode === 'cinematic' && (moveZ || moveX || moveY)) {
      this.setMode('fly');
    }

    if (this.mode === 'cinematic') {
      const pose = this.cinematic.update(dt);
      this.position = [...pose.position];
      this.target = [...pose.target];
      this.fov = pose.fov;
      return;
    }

    const boost = this.input.pressed('sprint') ? 2.4 : 1.0;
    const step = (this.mode === 'walk' ? 11.5 : this.speed) * boost * dt;
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const fwd = [-Math.sin(this.yaw) * cp, this.mode === 'fly' ? sp : 0, -Math.cos(this.yaw) * cp];
    const fLen = Math.hypot(fwd[0], fwd[1], fwd[2]) || 1;
    fwd[0] /= fLen;
    fwd[1] /= fLen;
    fwd[2] /= fLen;
    const right = [Math.cos(this.yaw), 0, -Math.sin(this.yaw)];

    const moving = Math.abs(moveZ) + Math.abs(moveX) > 0;
    this.position[0] += (fwd[0] * moveZ + right[0] * moveX) * step;
    this.position[1] += (fwd[1] * moveZ + moveY) * step;
    this.position[2] += (fwd[2] * moveZ + right[2] * moveX) * step;

    const water = this.worldConfig.waterLevel ?? 0;
    const groundY = sampleHeight(this.position[0], this.position[2], this.worldConfig);
    if (this.mode === 'walk') {
      if (moving) this.walkPhase += dt * (boost > 1 ? 11.5 : 7.5);
      const bob = moving ? Math.sin(this.walkPhase) * 0.11 : 0;
      const targetY = Math.max(groundY, water - 0.15) + this.eyeHeight + bob;
      this.position[1] += (targetY - this.position[1]) * Math.min(1, dt * 10);
    } else {
      const minY = Math.max(groundY + 1.6, water + 1.2);
      if (this.position[1] < minY) this.position[1] = minY;
    }

    const lookFwd = [-Math.sin(this.yaw) * cp, sp, -Math.cos(this.yaw) * cp];
    this.target = [
      this.position[0] + lookFwd[0] * 12,
      this.position[1] + lookFwd[1] * 12,
      this.position[2] + lookFwd[2] * 12,
    ];
  }

  dispose() {
    this.cinematic.pause();
    this.input.dispose();
    this.canvas?.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.canvas?.removeEventListener('wheel', this.onWheel);
  }
}
