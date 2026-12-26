// Draws the Skill Tree's surface on the graphics card: the room's black, plates set on it, and
// channels cut between them that fill with silver. One lamp lights everything and follows the pointer.
import type { Point } from "./skillGeometry";

export type Plate = {
  x: number; y: number; w: number; h: number;
  /** How round the corners are. */
  notch: number;
  /** 0 to 1: bound and polished, lifted by the pointer, chosen. */
  done: number; lift: number; picked: number;
  /** 0 far from anything known, 1 within reach. */
  near: number;
  /** For the centre: how much of its inner line is silver. Below 0 for every other plate. */
  share: number;
  face: [number, number, number];
};
export type Channel = { points: Point[]; w0: number; w1: number; fill: number; near: number; faint: boolean };
export type View = { x: number; y: number; z: number; width: number; height: number; dpr: number; lamp: Point };

const HEAD = `#version 300 es
precision highp float;
uniform vec3 cam; uniform vec2 size; uniform float dpr; uniform vec2 lamp; uniform vec3 ringc;
`;
const NOISE = `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float hide(vec2 p){ return noise(p * .34) * .55 + noise(p * .8) * .3 + noise(p * 1.9) * .15; }
vec3 desk(vec2 p){ float g = hide(p), soft = noise(p * .004); return vec3(.0100, .0100, .0104) * (.86 + g * .2 + soft * .1); }
float fall(vec2 p){ float d = length((p - lamp) * vec2(.8, 1.)); return .34 + .66 / (1. + d * d / 430000.); }
vec3 tone(vec3 c){ c = c / (c + 1.) * 1.2; return pow(max(c, 0.), vec3(1. / 2.2)); }
`;
const PLATE_V = `${HEAD}
layout(location = 0) in vec2 corner;
layout(location = 1) in vec4 box; layout(location = 2) in vec4 state; layout(location = 3) in vec4 more; layout(location = 4) in vec3 face;
out vec2 q; out vec2 world; flat out vec2 half_; flat out vec4 st; flat out vec4 mo; flat out vec3 fc;
void main(){
  q = corner * (box.zw * .5 + 46.); world = box.xy + q; half_ = box.zw * .5; st = state; mo = more; fc = face;
  vec2 s = (world * cam.z + cam.xy) / size; gl_Position = vec4(s.x * 2. - 1., 1. - s.y * 2., 0, 1);
}`;
const PLATE_F = `${HEAD}${NOISE}
in vec2 q; in vec2 world; flat in vec2 half_; flat in vec4 st; flat in vec4 mo; flat in vec3 fc; out vec4 color;
float plaque(vec2 p, vec2 b, float r){ vec2 d = abs(p) - b + r; return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - r; }
float sd(vec2 p){ return plaque(p, half_, mo.x); }
void main(){
  float done = st.x, lift = st.y, picked = st.z, near = st.w, share = mo.y, px = 1. / (cam.z * dpr);
  vec2 away = world - lamp; vec2 dir = away / max(length(away), 1.);
  float tall = 5. + lift * 5. + done * 3. + (share >= 0. ? 4. : 0.);
  float reach = clamp(length(away) / 420., .25, 1.3);
  float d = sd(q);
  float ds = sd(q - dir * tall * reach * 1.1 - vec2(0, tall * .35));
  float shade = .62 * (1. - smoothstep(-tall * .8, tall * 2.1 + 5., ds));
  shade = max(shade, .5 * (1. - smoothstep(-1., 5., d)));
  float ring = picked * (smoothstep(4. - px, 4. + px, d) - smoothstep(5.6 - px, 5.6 + px, d));
  float a = 1. - smoothstep(-px * .75, px * .75, d);
  vec2 e = vec2(.6, 0); vec2 g = vec2(sd(q + e.xy) - sd(q - e.xy), sd(q + e.yx) - sd(q - e.yx)); g /= max(length(g), .001);
  // The edge rolls up, a flat rim, then a step down to the face.
  float t = -d, big = share >= 0. ? 1. : 0., rim = mix(3.6, 5.4, big);
  float up = 1. - smoothstep(0., 2.6, t), step_ = smoothstep(rim - .4, rim + 1.2, t) * (1. - smoothstep(rim + 1.2, rim + 2.8, t));
  float line = big * smoothstep(rim + 6.2, rim + 7., t) * (1. - smoothstep(rim + 8.4, rim + 9.2, t));
  vec2 tilt = g * (up * 1.05 - step_ * .95);
  float metal = 1. - smoothstep(rim, rim + 1.1, t);
  float brushed = noise(world * vec2(.05, 1.6)) - .5;
  float pebble = noise(world * .9) * .6 + noise(world * 2.1) * .4;
  vec3 n = normalize(vec3(tilt + vec2(0., brushed * .10 * metal) + (pebble - .5) * .16 * (1. - metal), 1.));
  vec3 l = normalize(vec3(lamp - world, 300.)), v = vec3(0, 0, 1), hv = normalize(l + v), r = reflect(-v, n);
  float diff = max(dot(n, l), 0.), lit = fall(world);
  float bright = done, way = 0.;
  if (share >= 0.) { bright = 0.; float turn = fract(atan(q.x / half_.x, -q.y / half_.y) / 6.28318); way = share >= .999 ? 1. : 1. - smoothstep(share - .003, share + .003, turn); if (share <= .001) way = 0.; }
  vec3 bronze = mix(vec3(.018, .018, .019), vec3(.048, .048, .050), near);
  vec3 m = mix(bronze, vec3(.34, .34, .345), bright);
  // What the metal sees: a dark room with one long window.
  float env = .16 + .95 * smoothstep(-.15, .75, dot(r.xy, normalize(vec2(-.35, -.94)))) + .28 * smoothstep(.25, .8, dot(r.xy, vec2(.8, .55)));
  vec3 metalC = m * (env * .85 + diff * .5) * lit * 1.12 + mix(vec3(.10), vec3(1., 1., .98), bright) * pow(max(dot(n, hv), 0.), 60.) * mix(.10, .34, bright) * lit;
  vec3 raw = desk(world * 1.3 + 900.) * mix(1.25, 1.9, near);
  vec3 f = mix(raw, fc * (.82 + pebble * .32), smoothstep(0., 1., done));
  vec3 faceC = f * (.4 + .8 * diff) * lit * 1.25 + pow(max(dot(n, hv), 0.), 16.) * mix(.0012, .008, done) * lit;
  // The rim's own shadow on the face, on the side the lamp is.
  float inside = t - rim - 1.; faceC *= 1. - .42 * (1. - smoothstep(0., 8., inside)) * smoothstep(-.3, .9, dot(g, -dir) * -1. * -1.);
  faceC *= 1. - .22 * (1. - smoothstep(0., 12., inside));
  faceC = mix(faceC, mix(vec3(.011, .011, .012), vec3(.42, .42, .42) * (.45 + diff * .6) * lit, way), line * .95);
  vec3 c = tone(mix(faceC, metalC, metal));
  float alpha = max(a, shade * (1. - a));
  vec3 outC = c * a; alpha = a + shade * (1. - a);
  outC = mix(outC, ringc, ring * .8); alpha = max(alpha, ring * .8);
  color = vec4(outC + a * (hash(gl_FragCoord.xy) - .5) / 255., alpha);
}`;

const TRACK_V = `${HEAD}
layout(location = 0) in vec2 pos; layout(location = 1) in vec2 nrm; layout(location = 2) in vec4 info; layout(location = 3) in vec3 kind;
out vec2 world; out float across; out float wide; flat out vec3 kd; out vec2 nn; out float along; out float len;
void main(){ float w = info.z + 7.; across = info.x * w; wide = info.z; along = info.y; len = info.w; kd = kind; nn = nrm; world = pos + nrm * across;
  vec2 s = (world * cam.z + cam.xy) / size; gl_Position = vec4(s.x * 2. - 1., 1. - s.y * 2., 0, 1); }`;
const TRACK_F = `${HEAD}${NOISE}
in vec2 world; in float across; in float wide; flat in vec3 kd; in vec2 nn; in float along; in float len; out vec4 color;
void main(){
  float fill = kd.x, near = kd.y, faint = kd.z, px = 1. / (cam.z * dpr), u = across / wide;
  vec2 n2 = normalize(nn); float ab = abs(across);
  // A channel cut into the desk: dark on the lamp's side, a worn light edge on the other.
  float cut = 1. - smoothstep(wide + 1.4 - px, wide + 1.4 + px, ab);
  vec2 toLamp = normalize(lamp - world);
  float side = dot(n2 * sign(across), toLamp);
  float lip = smoothstep(wide + .2, wide + 1.4, ab) * (1. - smoothstep(wide + 1.4, wide + 3.2, ab)) * max(-side, 0.);
  vec3 l = normalize(vec3(lamp - world, 300.)); float lit = fall(world);
  vec3 hollow = normalize(vec3(-n2 * u * 1.1, 1.));
  vec3 floor_ = desk(world) * mix(.9, 1.5, near) * (.3 + .9 * max(dot(hollow, l), 0.)) * lit * 1.25;
  floor_ *= 1. - .5 * smoothstep(.2, 1., u * dot(n2, toLamp) * 1.2);
  // The brass: a half-round rod lying in it, with a bead where it ends.
  float on = fill <= 0. ? 0. : 1. - smoothstep(fill * len - px, fill * len + px, along);
  float tip = fill > 0. && fill < 1. ? 1. - smoothstep(0., 1., length(vec2(along - fill * len, across)) / (wide * 1.15)) : 0.;
  float rod = (1. - smoothstep(wide * .80 - px, wide * .80 + px, ab)) * max(on, step(.001, tip));
  float k = clamp(across / (wide * .80), -1., 1.);
  vec3 n = normalize(vec3(n2 * k * 1.25, sqrt(max(1. - k * k, .03)) + (noise(world * .35) - .5) * .08));
  vec3 r = reflect(vec3(0, 0, -1), n);
  float env = .13 + 1.0 * smoothstep(-.2, .7, dot(r.xy, normalize(vec2(-.35, -.94)))) + .22 * smoothstep(.2, .8, dot(r.xy, vec2(.8, .55)));
  vec3 brass = vec3(.34, .34, .345);
  float glint = pow(max(dot(n, normalize(l + vec3(0, 0, 1))), 0.), 34.);
  vec3 metal = brass * (env * .85 + max(dot(n, l), 0.) * .5) * lit * 1.12 + vec3(1., 1., .98) * glint * .42 * lit;
  vec3 c = mix(floor_, metal, rod);
  float a = cut * mix(1., .55, faint);
  vec3 outC = tone(c) * a;
  outC += vec3(.2, .2, .205) * lip * mix(.5, .85, near) * lit * (1. - faint * .6);
  color = vec4(outC, max(a, lip * .2));
}`;

function program(gl: WebGL2RenderingContext, v: string, f: string): WebGLProgram {
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, make(gl.VERTEX_SHADER, v)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, f)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link");
  return p;
}

export class Scene {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private plate!: WebGLProgram; private track!: WebGLProgram;
  private plateData!: WebGLBuffer; private trackData!: WebGLBuffer;
  private plateVao!: WebGLVertexArrayObject; private trackVao!: WebGLVertexArrayObject;
  private at = new Map<WebGLProgram, (WebGLUniformLocation | null)[]>();
  private strip = new Float32Array(0);
  private set = new Float32Array(0);
  /** What the branches on the card were made from. Moving the view or the lamp changes none of it. */
  private made: (Channel | Point[] | number | boolean)[] = [];
  private corners = 0;
  /** Told when the graphics card lets go of the drawing (false) and when it is back (true). */
  onChange: (ok: boolean) => void = () => {};
  ok = true;
  /** The page colour and the ink colour of the active theme, read from the tokens when the theme changes. */
  private ground: [number, number, number] = [0, 0, 0]; private ink: [number, number, number] = [.95, .95, .94];
  private themeKey = "";
  private readTheme() {
    const root = document.documentElement, key = (root.dataset.theme ?? "") + "|" + (root.dataset.scheme ?? "");
    if (key === this.themeKey) return;
    this.themeKey = key;
    const cs = getComputedStyle(root);
    this.ground = tokenRgb(cs.getPropertyValue("--bg-canvas"), this.ground);
    this.ink = tokenRgb(cs.getPropertyValue("--ink-primary"), this.ink);
  }

  /** Throws when the graphics card cannot do this; the caller then draws flat plates instead. */
  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "skt-paint";
    this.canvas.setAttribute("aria-hidden", "true");
    const gl = this.canvas.getContext("webgl2", { alpha: false, antialias: true, powerPreference: "high-performance" });
    if (!gl) throw new Error("no webgl2");
    this.gl = gl;
    this.build();
    this.canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); this.ok = false; this.onChange(false); });
    this.canvas.addEventListener("webglcontextrestored", () => { try { this.build(); this.ok = true; this.onChange(true); } catch { /* stays flat */ } });
  }

  private build() {
    const gl = this.gl;
    this.at.clear(); this.made = [];
    this.plate = program(gl, PLATE_V, PLATE_F); this.track = program(gl, TRACK_V, TRACK_F);
    for (const p of [this.plate, this.track]) this.at.set(p, ["cam", "size", "dpr", "lamp", "ringc"].map(n => gl.getUniformLocation(p, n)));
    const quad = gl.createBuffer()!;
    this.plateData = gl.createBuffer()!; this.trackData = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.plateVao = gl.createVertexArray()!; gl.bindVertexArray(this.plateVao);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.plateData);
    [[1, 4, 0], [2, 4, 16], [3, 4, 32], [4, 3, 48]].forEach(([at, n, off]) => { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, n, gl.FLOAT, false, 60, off); gl.vertexAttribDivisor(at, 1); });
    this.trackVao = gl.createVertexArray()!; gl.bindVertexArray(this.trackVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.trackData);
    [[0, 2, 0], [1, 2, 8], [2, 4, 16], [3, 3, 32]].forEach(([at, n, off]) => { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, n, gl.FLOAT, false, 44, off); });
    gl.bindVertexArray(null);
  }

  private use(p: WebGLProgram, v: View) {
    const gl = this.gl;
    const at = this.at.get(p)!;
    gl.useProgram(p);
    gl.uniform3f(at[0], v.x, v.y, v.z);
    gl.uniform2f(at[1], v.width, v.height);
    gl.uniform1f(at[2], v.dpr);
    gl.uniform2f(at[3], v.lamp.x, v.lamp.y);
    gl.uniform3f(at[4], this.ink[0], this.ink[1], this.ink[2]);
  }

  /** Turns the branches into strips and hands them to the card. */
  private weave(channels: Channel[]) {
    const gl = this.gl;
    const room = channels.reduce((n, c) => n + c.points.length * 66, 0);
    if (this.strip.length < room) this.strip = new Float32Array(room * 2);
    const out = this.strip;
    let n = 0;
    for (const c of channels) {
      const P = c.points, last = P.length - 1;
      let len = 0;
      for (let i = 1; i <= last; i++) len += Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y);
      if (len < 1) continue;
      let along = 0, px = 0, py = 0, pnx = 0, pny = 0, pa = 0, pw = 0;
      const vertex = (x: number, y: number, nx: number, ny: number, side: number, a: number, w: number) => {
        out[n++] = x; out[n++] = y; out[n++] = nx; out[n++] = ny; out[n++] = side; out[n++] = a; out[n++] = w; out[n++] = len; out[n++] = c.fill; out[n++] = c.near; out[n++] = c.faint ? 1 : 0;
      };
      for (let i = 0; i <= last; i++) {
        const p = P[i], a = P[Math.max(0, i - 1)], b = P[Math.min(last, i + 1)], L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        if (i) along += Math.hypot(p.x - a.x, p.y - a.y);
        const nx = -(b.y - a.y) / L, ny = (b.x - a.x) / L, w = c.w0 + (c.w1 - c.w0) * along / len;
        if (i) {
          vertex(px, py, pnx, pny, -1, pa, pw); vertex(px, py, pnx, pny, 1, pa, pw); vertex(p.x, p.y, nx, ny, -1, along, w);
          vertex(px, py, pnx, pny, 1, pa, pw); vertex(p.x, p.y, nx, ny, 1, along, w); vertex(p.x, p.y, nx, ny, -1, along, w);
        }
        px = p.x; py = p.y; pnx = nx; pny = ny; pa = along; pw = w;
      }
    }
    this.corners = n / 11;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.trackData);
    gl.bufferData(gl.ARRAY_BUFFER, out.subarray(0, n), gl.DYNAMIC_DRAW);
  }

  draw(v: View, plates: Plate[], channels: Channel[]) {
    const gl = this.gl, canvas = this.canvas, W = Math.round(v.width * v.dpr), H = Math.round(v.height * v.dpr);
    if (!this.ok || gl.isContextLost()) return;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    gl.viewport(0, 0, W, H);
    this.readTheme();
    gl.clearColor(this.ground[0], this.ground[1], this.ground[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // Channels with silver lie over the empty ones where they share a way.
    channels.sort((a, b) => a.fill - b.fill);
    const key = channels.flatMap(c => [c.points, c.fill, c.near, c.w0, c.faint]);
    const same = key.length === this.made.length && key.every((v, i) => v === this.made[i]);
    if (!same) { this.made = key; this.weave(channels); }
    if (this.corners) {
      this.use(this.track, v);
      gl.bindVertexArray(this.trackVao);
      gl.drawArrays(gl.TRIANGLES, 0, this.corners);
    }
    plates.sort((a, b) => a.lift - b.lift);
    if (this.set.length < plates.length * 15) this.set = new Float32Array(plates.length * 30);
    const data = this.set;
    plates.forEach((p, i) => {
      const o = i * 15;
      data[o] = p.x; data[o + 1] = p.y; data[o + 2] = p.w * (1 + p.lift * .018); data[o + 3] = p.h * (1 + p.lift * .018);
      data[o + 4] = p.done; data[o + 5] = p.lift; data[o + 6] = p.picked; data[o + 7] = p.near;
      data[o + 8] = p.notch; data[o + 9] = p.share; data[o + 10] = 0; data[o + 11] = 0;
      data[o + 12] = p.face[0]; data[o + 13] = p.face[1]; data[o + 14] = p.face[2];
    });
    this.use(this.plate, v);
    gl.bindVertexArray(this.plateVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.plateData);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, plates.length * 15), gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, plates.length);
    gl.bindVertexArray(null);
  }
}

let shared: Scene | null | undefined;
/** Keep one GPU surface. Concurrent trees use their own SVG fallback instead
 * of taking the canvas (and context change listener) out of the first pane. */
export function sharedScene(): Scene | null {
  if (shared === undefined) { try { shared = new Scene(); } catch { shared = null; } }
  return shared?.canvas.parentNode ? null : shared;
}

/** Reads a #hex or rgb() token value as 0..1 channels. */
function tokenRgb(raw: string, fallback: [number, number, number]): [number, number, number] {
  const s = raw.trim();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (m) { const h = m[1].length === 3 ? m[1].replace(/./g, c => c + c) : m[1]; return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]; }
  m = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/i.exec(s);
  if (m) return [+m[1] / 255, +m[2] / 255, +m[3] / 255];
  return fallback;
}
