// Paints the backdrop on the graphics card, so every setting changes at once and costs almost nothing.
//
// Quality, for any picture:
//  - larger than the window: scaled down once, from the original file, with the browser's best filter;
//  - smaller than the window: enlarged with a cubic filter instead of the usual smear, then sharpened;
//  - sharpening adapts to the detail around each point, so it brings out texture without white outlines;
//  - fades and dark areas get a trace of noise, finer than the eye sees, so they never show steps.
import { edgeColour, placeBox, type Backdrop, type Box, type Look, type Size } from "./backdrop.ts";

export const canPaint = () => typeof WebGL2RenderingContext !== "undefined";

const CORNERS = `#version 300 es
in vec2 p; out vec2 v; uniform bool toScreen;
void main() { v = p; gl_Position = vec4(p.x * 2. - 1., toScreen ? 1. - p.y * 2. : p.y * 2. - 1., 0, 1); }`;

const HEAD = `#version 300 es
precision highp float; in vec2 v; out vec4 o;
// Catmull-Rom: a cubic filter in nine reads. Smooth and crisp where the usual two-by-two filter is soft.
vec3 cubic(sampler2D t, vec2 uv, vec2 size) {
  vec2 at = uv * size, c = floor(at - .5) + .5, f = at - c;
  vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f);
  vec2 w = w1 + w2, a = (c - 1.) / size, b = (c + w2 / w) / size, d = (c + 2.) / size;
  vec3 s = texture(t, vec2(a.x, a.y)).rgb * w0.x * w0.y + texture(t, vec2(b.x, a.y)).rgb * w.x * w0.y + texture(t, vec2(d.x, a.y)).rgb * w3.x * w0.y
    + texture(t, vec2(a.x, b.y)).rgb * w0.x * w.y + texture(t, b).rgb * w.x * w.y + texture(t, vec2(d.x, b.y)).rgb * w3.x * w.y
    + texture(t, vec2(a.x, d.y)).rgb * w0.x * w3.y + texture(t, vec2(b.x, d.y)).rgb * w.x * w3.y + texture(t, d).rgb * w3.x * w3.y;
  return clamp(s, 0., 1.);
}
`;

/** Puts the picture where it belongs. `around` fills the room beside a picture that is shown whole. */
const PLACE = HEAD + `
uniform sampler2D pic, around; uniform vec4 box, part; uniform vec2 size, screen; uniform bool flip, large, whole; uniform vec2 aroundSize;
void main() {
  vec2 uv = (v * screen - box.xy) / box.zw;
  vec2 past = max(-uv, uv - 1.) * box.zw;
  if (flip) uv.x = 1. - uv.x;
  vec2 t = (clamp(uv, 0., 1.) - part.xy) / part.zw;
  vec3 c = large ? cubic(pic, t, size) : texture(pic, t).rgb;
  if (whole) c = mix(c, cubic(around, v, aroundSize) * .72, clamp(max(past.x, past.y) + .5, 0., 1.));
  o = vec4(c, 1);
}`;

const HALVE = HEAD + `uniform sampler2D pic; uniform vec2 px;
void main() { o = vec4((texture(pic, v + px * vec2(-1, -1)).rgb + texture(pic, v + px * vec2(1, -1)).rgb + texture(pic, v + px * vec2(-1, 1)).rgb + texture(pic, v + px).rgb) * .25, 1); }`;

const BLUR = HEAD + `uniform sampler2D pic; uniform vec2 along; uniform float sigma;
void main() {
  vec3 s = texture(pic, v).rgb; float n = 1.; int reach = int(ceil(sigma * 3.));
  for (int i = 1; i <= reach; i += 2) {
    // Two neighbours in one read.
    float a = float(i), b = a + 1., wa = exp(-a * a / (2. * sigma * sigma)), wb = exp(-b * b / (2. * sigma * sigma)), w = wa + wb, at = (a * wa + b * wb) / w;
    s += (texture(pic, v + along * at).rgb + texture(pic, v - along * at).rgb) * w; n += w * 2.;
  }
  o = vec4(s / n, 1);
}`;

const FINISH = HEAD + `
uniform sampler2D pic; uniform vec2 size, screen; uniform bool soft; uniform int side;
uniform float sharp, light, contrast, colour, warmth, wash, dim, fade, grain, dot; uniform vec3 washColour, veil, edge;
float grey(vec3 c) { return dot3(c); }
void main() {
  vec3 c = soft ? cubic(pic, v, size) : texture(pic, v).rgb;
  if (sharp > 0. && !soft) {
    vec2 px = 1. / size;
    vec3 a = texture(pic, v + vec2(0, -px.y)).rgb, b = texture(pic, v + vec2(-px.x, 0)).rgb, d = texture(pic, v + vec2(px.x, 0)).rgb, e = texture(pic, v + vec2(0, px.y)).rgb;
    vec3 low = min(c, min(min(a, b), min(d, e))), high = max(c, max(max(a, b), max(d, e)));
    // Less where the contrast is already high, so edges do not grow halos.
    vec3 w = sqrt(clamp(min(low, 1. - high) / max(high, .001), 0., 1.)) * -mix(0., .22, sharp);
    c = clamp((c + (a + b + d + e) * w) / (1. + 4. * w), 0., 1.);
  }
  c = pow(pow(c, vec3(2.2)) * exp2(light * 1.4), vec3(1. / 2.2));
  c = (c - .5) * (1. + contrast * .7) + .5;
  c *= vec3(1. + .2 * warmth, 1. + .03 * warmth, 1. - .24 * warmth);
  c = clamp(c, 0., 1.);
  c = clamp(mix(vec3(grey(c)), c, colour), 0., 1.);
  float g = grey(c);
  // The one colour, from its deep shade to its pale one, keeping the picture's light and dark.
  vec3 one = g < .5 ? washColour * g * 2. : mix(washColour, vec3(1), g * 2. - 1.);
  c = mix(c, one, wash);
  c = mix(c, veil, dim);
  if (fade > 0.) {
    float m;
    if (side == 0) m = smoothstep(1. - fade * .9, 1.32 - fade * .3, length((v - .5) * 2.) / 1.2);
    else { float from = side == 1 ? v.y : side == 2 ? 1. - v.y : side == 3 ? v.x : 1. - v.x; m = 1. - smoothstep(0., .08 + fade * .92, from); }
    c = mix(c, edge, m * min(1., .35 + fade));
  }
  vec2 at = floor(v * screen / dot);
  float n = fract(52.9829189 * fract(dot2(at, vec2(.06711056, .00583715)))), r = fract(sin(dot2(at, vec2(12.9898, 78.233))) * 43758.5453) + fract(sin(dot2(at, vec2(39.346, 11.135))) * 24634.6345) - 1.;
  c += r * grain * .16 * (1. - abs(grey(c) * 2. - 1.) * .55) + (n - .5) / 255.;
  o = vec4(c, 1);
}`.replace("float grey(vec3 c) { return dot3(c); }", "float dot2(vec2 a, vec2 b) { return a.x * b.x + a.y * b.y; }\nfloat grey(vec3 c) { return c.r * .2126 + c.g * .7152 + c.b * .0722; }");

interface Shader { program: WebGLProgram; at: Map<string, WebGLUniformLocation | null> }
interface Sheet { texture: WebGLTexture; frame: WebGLFramebuffer; width: number; height: number }
/** A piece of the picture on the graphics card. `part` says which piece, from 0 to 1. */
interface Source { texture: WebGLTexture; width: number; height: number; part: Box }
type Value = number | boolean | number[];

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const ALL: Box = { x: 0, y: 0, width: 1, height: 1 };
const SIDES = ["edges", "top", "bottom", "left", "right"];

export class BackdropPainter {
  private gl: WebGL2RenderingContext | null = null;
  private shaders: Record<string, Shader> = {};
  private sheets = new Map<string, Sheet>();
  private rough: Source | null = null;
  private exact: Source | null = null;
  /** The size of the picture itself, however much of it is loaded. */
  private media: Size = { width: 1, height: 1 };
  private box: Size = { width: 1, height: 1 };
  private item: Backdrop | null = null;
  private file: Blob | null = null;
  private waiting = 0;
  private refining = 0;
  private job = 0;
  private over = false;
  private painted = false;
  private readonly canvas: HTMLCanvasElement;
  private readonly onFirst: () => void;

  constructor(canvas: HTMLCanvasElement, onFirst: () => void) {
    this.canvas = canvas;
    this.onFirst = onFirst;
    canvas.addEventListener("webglcontextlost", this.lost);
    canvas.addEventListener("webglcontextrestored", this.restored);
    this.start();
  }

  /** False where the graphics card cannot be used; the caller then shows the file plainly. */
  get works() { return this.gl !== null; }

  private start() {
    const gl = this.canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, desynchronized: false, powerPreference: "low-power" });
    if (!gl) return;
    const make = (kind: number, text: string) => {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
      return shader;
    };
    const corners = make(gl.VERTEX_SHADER, CORNERS);
    for (const [name, text] of Object.entries({ place: PLACE, halve: HALVE, blur: BLUR, finish: FINISH })) {
      const program = gl.createProgram()!;
      gl.attachShader(program, corners);
      gl.attachShader(program, make(gl.FRAGMENT_SHADER, text));
      gl.bindAttribLocation(program, 0, "p");
      gl.linkProgram(program);
      this.shaders[name] = { program, at: new Map() };
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.gl = gl;
  }

  private lost = (event: Event) => { event.preventDefault(); this.gl = null; this.sheets.clear(); this.shaders = {}; this.rough = this.exact = null; };
  private restored = () => { this.start(); if (this.file) void this.still(this.file, this.media); else this.paint(); };

  dispose() {
    this.over = true;
    cancelAnimationFrame(this.waiting);
    window.clearTimeout(this.refining);
    this.canvas.removeEventListener("webglcontextlost", this.lost);
    this.canvas.removeEventListener("webglcontextrestored", this.restored);
    const { gl, canvas } = this;
    this.gl = null;
    this.drop("exact");
    this.drop("rough");
    // Gives the memory back at once instead of when the browser gets round to it.
    window.setTimeout(() => { if (!canvas.isConnected) gl?.getExtension("WEBGL_lose_context")?.loseContext(); }, 500);
  }

  /** The window's size in real pixels. */
  resize(box: Size) {
    if (box.width === this.box.width && box.height === this.box.height) return;
    this.box = box;
    this.refine();
    this.paint();
  }

  set(item: Backdrop) {
    const was = this.item?.look, now = item.look;
    this.item = item;
    if (was && (["x", "y", "zoom", "fit", "flip"] as const).some((key) => was[key] !== now[key])) this.refine();
    this.paint();
  }

  // ---- what is painted ----

  /** A picture that does not move. */
  async still(file: Blob, size: Size) {
    this.file = file;
    this.media = size;
    // Enough to follow the hand while the picture is moved. The exact piece follows as soon as it rests.
    const shrink = Math.min(1, 1600 / Math.max(size.width, size.height));
    const bitmap = await createImageBitmap(file, shrink < 1 ? { resizeWidth: Math.round(size.width * shrink), resizeHeight: Math.round(size.height * shrink), resizeQuality: "medium" } : {});
    if (this.over || !this.gl) { bitmap.close(); return; }
    this.rough = this.upload(this.rough, bitmap, bitmap.width, bitmap.height, ALL, true);
    bitmap.close();
    this.refine(0);
  }

  /** The next frame of something that moves. */
  frame(source: TexImageSource, width: number, height: number) {
    if (!this.gl || !width || !height) return;
    this.media = { width, height };
    this.exact = this.upload(this.exact, source, width, height, ALL, false);
    this.draw();
  }

  /** Loads just the piece in view, at exactly the size it is shown. */
  private refine(after = 140) {
    window.clearTimeout(this.refining);
    if (!this.file) return;
    const job = ++this.job;
    this.drop("exact");
    this.refining = window.setTimeout(async () => {
      const { file, media, box, item } = this;
      if (!file || !item) return;
      const placed = placeBox(media, box, item.look), scale = placed.width / media.width;
      const across = Math.max(1, Math.round(placed.width)), down = Math.max(1, Math.round(placed.height));
      const ready = async (bitmap: ImageBitmap | null, part: Box) => {
        if (bitmap && !this.over && this.gl && job === this.job) {
          this.exact = this.upload(this.exact, bitmap, bitmap.width, bitmap.height, part, false);
          this.paint();
        }
        bitmap?.close();
      };
      // Usually the whole picture fits: scaled once to its exact size, then copied pixel for pixel.
      if (scale < 1 && across * down <= box.width * box.height * 3.5) {
        return ready(await createImageBitmap(file, { resizeWidth: across, resizeHeight: down, resizeQuality: "high" }).catch(() => null), ALL);
      }
      const left = Math.max(0, -placed.x / scale), top = Math.max(0, -placed.y / scale);
      const [x, y] = [Math.floor(left), Math.floor(top)];
      const width = Math.min(media.width - x, Math.ceil((Math.min(box.width, placed.x + placed.width) - Math.max(0, placed.x)) / scale) + 1);
      const height = Math.min(media.height - y, Math.ceil((Math.min(box.height, placed.y + placed.height) - Math.max(0, placed.y)) / scale) + 1);
      // The mirror is made while painting, so the piece has to come from the other side.
      const from = item.look.flip ? Math.max(0, media.width - x - width) : x;
      const smaller = scale < 1 ? { resizeWidth: Math.max(1, Math.round(width * scale)), resizeHeight: Math.max(1, Math.round(height * scale)), resizeQuality: "high" as const } : {};
      const bitmap = await createImageBitmap(file, from, y, Math.max(1, width), Math.max(1, height), smaller).catch(() => null);
      return ready(bitmap, { x: from / media.width, y: y / media.height, width: width / media.width, height: height / media.height });
    }, after);
  }

  private drop(which: "exact" | "rough") {
    const source = this[which];
    if (source) this.gl?.deleteTexture(source.texture);
    this[which] = null;
  }

  private upload(old: Source | null, from: TexImageSource, width: number, height: number, part: Box, mips: boolean): Source {
    const gl = this.gl!;
    const texture = old?.texture ?? gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, from);
    if (!old) this.smooth(mips);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    return { texture, width, height, part };
  }

  private smooth(mips = false) {
    const gl = this.gl!;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // ---- painting ----

  /** Many changes in one moment become one painting. */
  paint() {
    if (!this.waiting) this.waiting = requestAnimationFrame(() => { this.waiting = 0; this.draw(); });
  }

  private sheet(name: string, width: number, height: number): Sheet {
    const gl = this.gl!, had = this.sheets.get(name);
    if (had && had.width === width && had.height === height) return had;
    const texture = had?.texture ?? gl.createTexture()!, frame = had?.frame ?? gl.createFramebuffer()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    if (!had) this.smooth();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const made = { texture, frame, width, height };
    this.sheets.set(name, made);
    return made;
  }

  private run(name: string, to: Sheet | null, textures: Record<string, WebGLTexture>, values: Record<string, Value>, whole: string[] = []) {
    const gl = this.gl!, shader = this.shaders[name];
    gl.useProgram(shader.program);
    const place = (key: string) => {
      if (!shader.at.has(key)) shader.at.set(key, gl.getUniformLocation(shader.program, key));
      return shader.at.get(key)!;
    };
    Object.entries(textures).forEach(([key, texture], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(place(key), unit);
    });
    gl.uniform1i(place("toScreen"), to ? 0 : 1);
    for (const [key, value] of Object.entries(values)) {
      if (typeof value === "boolean" || whole.includes(key)) gl.uniform1i(place(key), Number(value));
      else if (typeof value === "number") gl.uniform1f(place(key), value);
      else if (value.length === 2) gl.uniform2fv(place(key), value);
      else if (value.length === 3) gl.uniform3fv(place(key), value);
      else gl.uniform4fv(place(key), value);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.frame ?? null);
    gl.viewport(0, 0, to?.width ?? this.canvas.width, to?.height ?? this.canvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** A true, even blur. The picture is halved first, so a wide blur costs no more than a small one. */
  private blurred(from: Sheet, sigma: number, name: string): Sheet {
    let sheet = from, wide = sigma;
    for (let n = 1; wide > 5 && Math.min(sheet.width, sheet.height) > 24; n++) {
      const next = this.sheet(`${name}-half-${n}`, Math.max(1, sheet.width >> 1), Math.max(1, sheet.height >> 1));
      this.run("halve", next, { pic: sheet.texture }, { px: [0.5 / sheet.width, 0.5 / sheet.height] });
      sheet = next;
      wide /= 2;
    }
    const across = this.sheet(`${name}-across`, sheet.width, sheet.height), done = this.sheet(`${name}-done`, sheet.width, sheet.height);
    this.run("blur", across, { pic: sheet.texture }, { along: [1 / sheet.width, 0], sigma: wide });
    this.run("blur", done, { pic: across.texture }, { along: [0, 1 / sheet.height], sigma: wide });
    return done;
  }

  private place(to: Sheet, source: Source, look: Look, around: Sheet | null) {
    const placed = placeBox(this.media, this.box, look), { part } = source;
    // Whole pixels, so a picture prepared at its exact size is copied and not smeared.
    const snap = [to.width / this.box.width, to.height / this.box.height];
    const box = [Math.round(placed.x) * snap[0], Math.round(placed.y) * snap[1], Math.round(placed.width) * snap[0], Math.round(placed.height) * snap[1]];
    const large = (part.width * placed.width * snap[0]) / source.width > 1.02;
    this.run("place", to, { pic: source.texture, around: (around ?? source).texture }, {
      box, part: [part.x, part.y, part.width, part.height], size: [source.width, source.height], screen: [to.width, to.height],
      flip: look.flip, large, whole: around !== null, aroundSize: around ? [around.width, around.height] : [1, 1],
    });
  }

  private draw() {
    const source = this.exact ?? this.rough, { gl, item, box, canvas } = this;
    if (!gl || !source || !item || gl.isContextLost()) return;
    const { look } = item;
    if (canvas.width !== box.width || canvas.height !== box.height) { canvas.width = box.width; canvas.height = box.height; }
    const ratio = window.devicePixelRatio;
    let around: Sheet | null = null;
    if (look.fit === "whole") {
      const small = this.sheet("around", Math.max(1, box.width >> 2), Math.max(1, box.height >> 2));
      this.place(small, this.rough ?? source, { ...look, fit: "fill", zoom: 1, x: 50, y: 50 }, null);
      around = this.blurred(small, 10 * ratio, "around");
    }
    let picture = this.sheet("picture", box.width, box.height);
    this.place(picture, source, look, around);
    const soft = look.blur > 0;
    if (soft) picture = this.blurred(picture, look.blur * ratio * 0.6, "blur");
    // An enlarged picture gets a little more sharpening by itself.
    const grown = Math.max(1, placeBox(this.media, box, look).width / this.media.width);
    this.run("finish", null, { pic: picture.texture }, {
      size: [picture.width, picture.height], screen: [box.width, box.height], soft: picture.width !== box.width, side: SIDES.indexOf(look.fadeFrom),
      sharp: soft ? 0 : Math.min(1, look.sharp / 100 + (look.sharp ? Math.min(0.25, (grown - 1) * 0.12) : 0)),
      light: look.light / 100, contrast: look.contrast / 100, colour: look.colour / 100, warmth: look.warmth / 100, wash: look.wash / 100, washColour: rgb(look.washColour || item.tint),
      dim: look.dim / 100, veil: look.tone === "dark" ? [0, 0, 0] : [1, 1, 1], fade: look.fade / 100, edge: rgb(edgeColour(item)), grain: look.grain / 100, dot: Math.max(1, Math.round(ratio)),
    }, ["side"]);
    if (!this.painted) { this.painted = true; this.onFirst(); }
  }
}
