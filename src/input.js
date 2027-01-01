export class InputManager {
  constructor(target = globalThis.window) {
    this.target = target; this.bindings = new Map(); this.down = new Set();
    this.onDown = event => { const key=event.key.toLowerCase(); if(this.isBound(key)){event.preventDefault?.();this.down.add(key)} };
    this.onUp = event => this.down.delete(event.key.toLowerCase());
    this.onBlur = () => this.down.clear();
    target?.addEventListener('keydown',this.onDown); target?.addEventListener('keyup',this.onUp); target?.addEventListener('blur',this.onBlur);
  }
  bind(action, keys) { this.bindings.set(action,new Set(keys.map(key=>key.toLowerCase()))); return this; }
  isBound(key) { for(const keys of this.bindings.values()) if(keys.has(key)) return true; return false; }
  pressed(action) { return [...(this.bindings.get(action)??[])].some(key=>this.down.has(key)); }
  axis(positive,negative) { return Number(this.pressed(positive))-Number(this.pressed(negative)); }
  dispose() { this.target?.removeEventListener('keydown',this.onDown);this.target?.removeEventListener('keyup',this.onUp);this.target?.removeEventListener('blur',this.onBlur);this.down.clear();this.bindings.clear(); }
}
