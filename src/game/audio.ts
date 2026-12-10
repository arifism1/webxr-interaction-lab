// All audio is synthesized at runtime with WebAudio (original, no samples): SFX voices,
// spatialised with HRTF panners at the hit position, and a small synthwave music loop.

export type Sfx = 'dingding' | 'tick' | 'best' | 'hot' | 'throw' | 'grab' | 'can' | 'dent' | 'bottle' | 'quack' | 'target' | 'bullseye' | 'bell' | 'clear' | 'combo' | 'miss' | 'bounce' | 'count' | 'go' | 'click' | 'end' | 'star' | 'teleport' | 'warn';

interface Pos { x: number; y: number; z: number }

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private verbSend!: GainNode;
  private musicBus!: GainNode;
  private noise!: AudioBuffer;
  private vol = { master: 0.8, music: 0.5, sfx: 0.9 };
  muted = false;
  private musicOn = false;
  private nextNote = 0;
  private step = 0;
  private timer: number | undefined;

  /** Create or resume the context; call from a user gesture. */
  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;
      this.master = ctx.createGain();
      const comp = ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(ctx.destination);
      this.sfxBus = ctx.createGain();
      this.musicBus = ctx.createGain();
      this.sfxBus.connect(this.master);
      this.musicBus.connect(this.master);
      // Room reverb: a short synthesized impulse response on a send from the SFX bus.
      const ir = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 1.6), ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        let seed = 12345 + ch * 777;
        for (let i = 0; i < d.length; i++) { seed = (seed * 16807) % 2147483647; d[i] = ((seed / 2147483647) * 2 - 1) * Math.pow(1 - i / d.length, 3.2); }
      }
      const conv = ctx.createConvolver();
      conv.buffer = ir;
      this.verbSend = ctx.createGain();
      this.verbSend.gain.value = 0.22;
      this.sfxBus.connect(this.verbSend).connect(conv).connect(this.master);
      this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      let s = 1;
      for (let i = 0; i < d.length; i++) { s = (s * 16807) % 2147483647; d[i] = (s / 2147483647) * 2 - 1; }
      this.applyVolumes();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setVolumes(v: { master: number; music: number; sfx: number }): void {
    this.vol = { ...v };
    this.applyVolumes();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    this.applyVolumes();
    return this.muted;
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.vol.master, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(this.vol.sfx, t, 0.05);
    this.musicBus.gain.setTargetAtTime(this.vol.music * 0.45, t, 0.05);
  }

  setListener(p: Pos, fwd: Pos, up: Pos): void {
    const l = this.ctx?.listener;
    if (!l) return;
    if (l.positionX) {
      l.positionX.value = p.x; l.positionY.value = p.y; l.positionZ.value = p.z;
      l.forwardX.value = fwd.x; l.forwardY.value = fwd.y; l.forwardZ.value = fwd.z;
      l.upX.value = up.x; l.upY.value = up.y; l.upZ.value = up.z;
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z);
    }
  }

  private out(pos?: Pos): AudioNode {
    const ctx = this.ctx!;
    if (!pos) return this.sfxBus;
    const p = ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 1.5;
    p.rolloffFactor = 0.8;
    p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
    p.connect(this.sfxBus);
    return p;
  }

  private tone(dest: AudioNode, type: OscillatorType, f: number, t0: number, dur: number, gain: number, fEnd?: number, attack = 0.004): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t0);
    if (fEnd) o.frequency.exponentialRampToValueAtTime(fEnd, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(dest);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }

  private hiss(dest: AudioNode, t0: number, dur: number, gain: number, filter: BiquadFilterType, f0: number, f1?: number, q = 1): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const bq = ctx.createBiquadFilter();
    bq.type = filter;
    bq.Q.value = q;
    bq.frequency.setValueAtTime(f0, t0);
    if (f1) bq.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(bq).connect(g).connect(dest);
    src.start(t0, Math.random() * 0.5);
    src.stop(t0 + dur + 0.02);
  }

  play(name: Sfx, pos?: Pos, intensity = 1, pitch = 1): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.005;
    const d = this.out(pos);
    const k = Math.max(0.15, Math.min(1.5, intensity));
    switch (name) {
      case 'throw': this.hiss(d, t, 0.22, 0.25 * k, 'bandpass', 600, 2400, 0.8); break;
      case 'grab': this.tone(d, 'sine', 320, t, 0.08, 0.2, 520); break;
      case 'can': {
        // Thin aluminium: click transient, a few detuned inharmonic partials, short ring.
        const p = pitch * (0.9 + Math.random() * 0.2);
        this.hiss(d, t, 0.025, 0.35 * k, 'highpass', 4000);
        for (const [f, g, dur] of [[480, 0.14, 0.16], [1210, 0.09, 0.22], [1975, 0.06, 0.3], [3330, 0.035, 0.18]] as const) this.tone(d, 'triangle', f * p * (0.97 + Math.random() * 0.06), t, dur + Math.random() * 0.1, g * k);
        break;
      }
      case 'dent':
        // The ball crumpling a can: low thunk plus a crunchy band of noise.
        this.tone(d, 'sine', 160 * pitch, t, 0.12, 0.3 * k, 70);
        this.hiss(d, t, 0.09, 0.3 * k, 'bandpass', 1800, 700, 1.4);
        this.tone(d, 'square', 900 * pitch, t, 0.05, 0.05 * k, 500);
        break;
      case 'bottle': {
        // Glass: sharp crack, bright noise shower and a few random high tinkles.
        this.hiss(d, t, 0.04, 0.5 * k, 'highpass', 2500);
        this.hiss(d, t + 0.01, 0.45, 0.22 * k, 'bandpass', 6000, 3000, 2);
        for (let i = 0; i < 7; i++) this.tone(d, 'sine', 2400 + Math.random() * 4200, t + 0.02 + Math.random() * 0.25, 0.08 + Math.random() * 0.12, 0.05 * k);
        break;
      }
      case 'dingding':
        for (const dt of [0, 0.16]) for (const [m, g, dur] of [[1, 0.16, 0.9], [2.76, 0.07, 0.6], [5.4, 0.04, 0.3]] as const) this.tone(d, 'sine', 1046 * m * (dt ? 1.12 : 1), t + dt, dur, g, undefined, 0.002);
        break;
      case 'tick':
        this.hiss(d, t, 0.025, 0.25, 'bandpass', 2400, undefined, 6);
        this.tone(d, 'sine', 1500 * pitch, t, 0.04, 0.08);
        break;
      case 'best':
        [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => this.tone(d, i % 2 ? 'triangle' : 'square', f, t + i * 0.09, i === 6 ? 0.7 : 0.14, i === 6 ? 0.09 : 0.06));
        break;
      case 'hot':
        [880, 1175, 1760].forEach((f, i) => this.tone(d, 'square', f, t + i * 0.05, 0.08, 0.05));
        break;
      case 'quack': {
        // Rubber-duck quack: buzzy sawtooth through a vowel-ish band-pass, pitch falling.
        const ctx = this.ctx!;
        const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), gn = ctx.createGain();
        o.type = 'sawtooth';
        const p0 = 520 * pitch * (0.92 + Math.random() * 0.16);
        o.frequency.setValueAtTime(p0, t); o.frequency.exponentialRampToValueAtTime(p0 * 0.62, t + 0.16);
        f.type = 'bandpass'; f.Q.value = 3; f.frequency.setValueAtTime(1300, t); f.frequency.exponentialRampToValueAtTime(800, t + 0.16);
        gn.gain.setValueAtTime(0.0001, t); gn.gain.exponentialRampToValueAtTime(0.22 * k, t + 0.015); gn.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        o.connect(f).connect(gn).connect(d);
        o.start(t); o.stop(t + 0.2);
        break;
      }
      case 'target':
        this.hiss(d, t, 0.06, 0.35 * k, 'lowpass', 900);
        this.tone(d, 'sine', 880, t + 0.01, 0.35, 0.18);
        this.tone(d, 'sine', 1320, t + 0.06, 0.3, 0.12);
        break;
      case 'bullseye':
        this.hiss(d, t, 0.06, 0.35 * k, 'lowpass', 900);
        [988, 1319, 1976].forEach((f, i) => this.tone(d, 'square', f, t + i * 0.06, 0.18, 0.06));
        this.tone(d, 'sine', 2637, t + 0.18, 0.5, 0.1);
        break;
      case 'bell':
        for (const [m, g, dur] of [[1, 0.25, 2.4], [2.76, 0.12, 1.6], [5.4, 0.07, 0.9], [8.93, 0.04, 0.5]] as const) this.tone(d, 'sine', 660 * m, t, dur, g, undefined, 0.002);
        break;
      case 'clear': [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(d, 'square', f, t + i * 0.07, 0.2, 0.06)); break;
      case 'combo': this.tone(d, 'square', 440 * pitch, t, 0.12, 0.07, 880 * pitch); break;
      case 'miss': this.tone(d, 'sine', 180, t, 0.25, 0.12, 90); break;
      case 'bounce': this.tone(d, 'sine', 140 * pitch, t, 0.09, 0.18 * k, 70); this.hiss(d, t, 0.03, 0.08 * k, 'lowpass', 1200); break;
      case 'count': this.tone(d, 'square', 660, t, 0.14, 0.08); break;
      case 'go': this.tone(d, 'square', 990, t, 0.35, 0.1); this.tone(d, 'square', 1485, t, 0.35, 0.05); break;
      case 'warn': this.tone(d, 'sine', 1200, t, 0.08, 0.08); break;
      case 'click': this.tone(d, 'square', 1800, t, 0.03, 0.05); break;
      case 'teleport': this.hiss(d, t, 0.25, 0.15, 'bandpass', 3000, 400, 2); this.tone(d, 'sine', 900, t, 0.2, 0.06, 300); break;
      case 'star': this.tone(d, 'triangle', 1047 * pitch, t, 0.4, 0.14); this.tone(d, 'sine', 2093 * pitch, t, 0.5, 0.06); break;
      case 'end': [784, 659, 523, 784, 1047].forEach((f, i) => this.tone(d, 'square', f, t + i * 0.12, i === 4 ? 0.6 : 0.16, 0.07)); break;
    }
  }

  // ---------------- arcade-hall bed: low mains hum plus distant cabinet bleeps ----------------
  private ambOn = false;
  startAmbience(): void {
    if (!this.ctx || this.ambOn) return;
    this.ambOn = true;
    const ctx = this.ctx;
    const bed = ctx.createGain();
    bed.gain.value = 0.5;
    bed.connect(this.musicBus);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 220;
    lp.connect(bed);
    for (const [f, g] of [[50, 0.05], [100, 0.025], [150.5, 0.012]] as const) {
      const o = ctx.createOscillator(); const gn = ctx.createGain();
      o.frequency.value = f; gn.gain.value = g;
      o.connect(gn).connect(lp); o.start();
    }
    const room = ctx.createBufferSource(); room.buffer = this.noise; room.loop = true;
    const rf = ctx.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = 500;
    const rg = ctx.createGain(); rg.gain.value = 0.03;
    room.connect(rf).connect(rg).connect(bed); room.start();
    const bleep = () => {
      if (!this.ctx || !this.ambOn) return;
      const t = this.ctx.currentTime + 0.02;
      const pan = this.ctx.createStereoPanner(); pan.pan.value = Math.random() * 1.6 - 0.8;
      const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400;
      const g = this.ctx.createGain(); g.gain.value = 0.35;
      pan.connect(f).connect(g).connect(bed);
      const base = [262, 330, 392, 523][Math.floor(Math.random() * 4)];
      const n = 2 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) this.tone(pan, 'square', base * [1, 1.25, 1.5, 2][i % 4], t + i * 0.07, 0.06, 0.05);
      window.setTimeout(bleep, 700 + Math.random() * 2600);
    };
    bleep();
  }

  // ---------------- music: 4-bar synthwave loop (Am F C G), scheduled with lookahead ----------------
  startMusic(): void {
    if (!this.ctx || this.musicOn) return;
    this.musicOn = true;
    this.nextNote = this.ctx.currentTime + 0.1;
    this.step = 0;
    this.timer = window.setInterval(() => this.schedule(), 25);
  }

  stopMusic(): void {
    this.musicOn = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicOn) return;
    const bpm = 108, sixteenth = 60 / bpm / 4;
    const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
    const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);
    while (this.nextNote < ctx.currentTime + 0.12) {
      const t = this.nextNote, s = this.step % 64, bar = Math.floor(s / 16), chord = chords[bar];
      if (s % 4 === 0 || s % 16 === 10) this.tone(this.musicBus, 'triangle', midi(chord[0] - 24), t, sixteenth * 3, 0.22);
      if (s % 2 === 0) this.tone(this.musicBus, 'square', midi(chord[(s / 2) % 3] + 12 + (s % 8 === 6 ? 12 : 0)), t, sixteenth * 1.6, 0.035);
      if (s % 4 === 2) this.hiss(this.musicBus, t, 0.04, 0.05, 'highpass', 7000);
      if (s % 8 === 4) this.hiss(this.musicBus, t, 0.12, 0.08, 'bandpass', 1800, 900, 0.7);
      if (s % 16 === 0) this.tone(this.musicBus, 'sine', 55, t, 0.25, 0.3, 40);
      this.nextNote += sixteenth;
      this.step++;
    }
  }
}
