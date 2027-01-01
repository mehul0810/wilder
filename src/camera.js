export class Camera2D {
  constructor({width,height,x=0,y=0,zoom=1}) { this.width=width;this.height=height;this.x=x;this.y=y;this.zoom=zoom; }
  follow(target) { this.x=target.x;this.y=target.y; }
  worldToScreen(point) { return {x:(point.x-this.x)*this.zoom+this.width/2,y:(point.y-this.y)*this.zoom+this.height/2}; }
  screenToWorld(point) { return {x:(point.x-this.width/2)/this.zoom+this.x,y:(point.y-this.height/2)/this.zoom+this.y}; }
}
