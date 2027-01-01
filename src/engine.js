import { FixedStepLoop, ResourceScope } from './runtime.js';

const ORDER = ['webgpu', 'webgl2', 'canvas2d'];

export class Scene {
  constructor() { this.entities = new Map(); this.systems = new Set(); this.nextId = 1; }
  add(entity) { const id = entity.id ?? this.nextId++; this.entities.set(id, { ...entity, id }); return id; }
  remove(id) { return this.entities.delete(id); }
  addSystem(system) { this.systems.add(system); return () => this.systems.delete(system); }
  update(dt) { for (const system of this.systems) system.update?.(this, dt); }
  dispose() { for (const system of this.systems) system.dispose?.(); this.systems.clear(); this.entities.clear(); }
}

export class Canvas2DRenderer {
  constructor(draw) { this.name = 'canvas2d'; this.drawScene = draw; }
  async initialize(canvas) {
    this.context = canvas.getContext('2d');
    if (!this.context) throw new Error('Canvas 2D is unavailable');
  }
  render(scene, interpolation, metrics) { this.drawScene(this.context, scene, interpolation, metrics); }
  dispose() { this.context = null; }
}

export class GameEngine {
  constructor({ scene = new Scene(), renderers = [], step = 1 / 60, maxSteps = 5 } = {}) {
    this.scene = scene; this.renderers = new Map(renderers.map(r => [r.name, r]));
    this.step = step; this.maxSteps = maxSteps; this.resources = new ResourceScope();
    this.renderer = null; this.loop = null; this.state = 'created';
  }
  async initialize(canvas) {
    if (this.state !== 'created') throw new Error(`Cannot initialize engine in ${this.state} state`);
    this.state = 'initializing';
    const errors = [];
    for (const name of ORDER) {
      const candidate = this.renderers.get(name);
      if (!candidate) continue;
      try { await candidate.initialize(canvas); this.renderer = this.resources.own(candidate); this.state = 'ready'; return name; }
      catch (error) { errors.push(`${name}: ${error.message}`); candidate.dispose?.(); }
    }
    this.state = 'failed'; throw new Error(`No renderer initialized. ${errors.join('; ')}`);
  }
  start() {
    if (this.state !== 'ready') throw new Error(`Cannot start engine in ${this.state} state`);
    this.loop = new FixedStepLoop({ step: this.step, maxSteps: this.maxSteps,
      update: dt => this.scene.update(dt),
      render: alpha => this.renderer.render(this.scene, alpha, this.loop.metrics()) });
    this.state = 'running'; this.loop.start();
  }
  dispose() {
    this.loop?.stop(); this.scene.dispose(); this.resources.dispose(); this.state = 'disposed';
  }
}

export { ORDER as RENDERER_ORDER };
