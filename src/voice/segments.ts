// Cuts a stream of sound into pieces that end where the speaker pauses, so words can be written while they keep talking.
// Pure: sound goes in as numbers, pieces come out. listen.ts feeds it from the microphone.

export const RATE = 16_000;
/** One step of listening: 30 ms. */
const FRAME = 480;
const MS = 30;

export interface SegmentOptions {
  /** A pause this long ends a piece. Long enough that a breath in the middle of a sentence does not. */
  pause?: number;
  /** Shorter sounds are knocks and clicks, not words. */
  shortest?: number;
  /** A piece never grows longer than this, even without a pause. */
  longest?: number;
}
export interface Piece {
  sound: Float32Array;
  /** Grows with every moment of speech. Two pieces with the same number hold the same words. */
  said: number;
}

const loudness = (frame: Float32Array) => {
  let sum = 0;
  for (const v of frame) sum += v * v;
  return Math.sqrt(sum / frame.length);
};
/** Quieter than this is the hiss of the microphone itself. A soft voice across a desk is about 0.003. */
const HISS = 0.0009;

export class Segmenter {
  private readonly pause: number;
  private readonly shortest: number;
  private readonly longest: number;
  private rest = new Float32Array(0);
  /** The last moments of quiet, so the first sound of a word is not cut off. */
  private before: Float32Array[] = [];
  private piece: Float32Array[] = [];
  private levels: number[] = [];
  /** The last three seconds, to know how loud the room is when nobody talks. It starts silent, for people who talk at once. */
  private lately: number[] = Array(40).fill(0);
  private room = HISS;
  private talking = false;
  private loud = 0;
  private quiet = 0;
  private said = 0;
  private loudest = 0.02;
  /** 0 to 1, for the moving bars. Measured against this voice, so a soft one moves them too. */
  level = 0;

  constructor({ pause = 850, shortest = 150, longest = 18_000 }: SegmentOptions = {}) {
    this.pause = pause / MS;
    this.shortest = shortest / MS;
    this.longest = longest / MS;
  }

  /** How long it has been quiet inside a piece, in milliseconds. */
  get quietFor() { return this.talking ? this.quiet * MS : 0; }
  /** Anything louder than the room so far, ever. */
  get heard() { return this.said > 0; }

  /** The piece as it is now, while it still grows. */
  current(): Piece | null {
    return this.talking && this.loud >= this.shortest ? { sound: this.join(this.piece), said: this.said } : null;
  }

  push(samples: Float32Array): Piece[] {
    const all = new Float32Array(this.rest.length + samples.length);
    all.set(this.rest);
    all.set(samples, this.rest.length);
    const done: Piece[] = [];
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) {
      const piece = this.step(all.slice(at, at + FRAME));
      if (piece) done.push(piece);
    }
    this.rest = all.slice(at);
    return done;
  }

  /** What is left when listening stops. */
  finish(): Piece | null {
    const piece = this.talking ? this.take(this.piece.length) : null;
    this.rest = new Float32Array(0);
    this.before = [];
    return piece;
  }

  private step(frame: Float32Array): Piece | null {
    const level = loudness(frame);
    this.lately.push(level);
    if (this.lately.length > 100) this.lately.shift();
    // The quietest tenth of the last seconds is the room. While somebody talks it can only be found to be quieter.
    // A voice always rises and falls, so a sound that stays level for three seconds is the room too: a fan, or an engine.
    const order = [...this.lately].sort((a, b) => a - b), floor = Math.max(HISS, order[Math.floor(order.length / 10)]);
    const steady = floor > order[order.length >> 1] * 0.75;
    this.room = !this.talking || steady ? floor : Math.min(this.room, floor);
    this.loudest = Math.max(this.loudest * 0.9985, level, this.room * 6);
    this.level = Math.min(1, Math.max(0, (level - this.room) / (this.loudest * 0.7)));

    if (!this.talking) {
      this.before.push(frame);
      if (this.before.length > 14) this.before.shift();
      if (level < Math.max(HISS * 1.6, this.room * 2.2)) return null;
      this.talking = true;
      this.piece = this.before;
      this.levels = this.before.map(loudness);
      this.before = [];
      this.loud = 1;
      this.quiet = 0;
      this.said++;
      return null;
    }
    this.piece.push(frame);
    this.levels.push(level);
    if (level >= Math.max(HISS * 1.3, this.room * 1.7)) { this.loud++; this.said++; this.quiet = 0; } else this.quiet++;
    if (this.quiet >= this.pause) return this.take(this.piece.length);
    if (this.piece.length < this.longest) return null;
    // Too long without a pause: cut at the quietest moment of the last three seconds, between words.
    let cut = this.levels.length - 1;
    for (let i = Math.max(1, this.levels.length - 100); i < this.levels.length; i++) if (this.levels[i] < this.levels[cut]) cut = i;
    return this.take(cut + 1);
  }

  private join(frames: Float32Array[]) {
    const joined = new Float32Array(frames.length * FRAME);
    frames.forEach((f, i) => joined.set(f, i * FRAME));
    return joined;
  }

  private take(count: number): Piece | null {
    const frames = this.piece.slice(0, count), left = this.piece.slice(count);
    const enough = this.loud >= this.shortest, said = this.said;
    this.piece = left;
    this.levels = this.levels.slice(count);
    this.talking = left.length > 0;
    this.loud = left.length;
    this.quiet = 0;
    // What is left over belongs to the next piece, so it must not look the same as this one.
    if (left.length) this.said++;
    return enough ? { sound: this.join(frames), said } : null;
  }
}

/** 16-bit sound as text, the form the core reads. */
export function encode(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2), view = new DataView(bytes.buffer);
  samples.forEach((v, i) => view.setInt16(i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
