// Áudio sintetizado na hora com Web Audio — sem arquivos de som.
// Efeitos (madeira, esteira, pop) + uma trilha lo-fi procedural com chiado de vinil.

type Sfx = 'land' | 'drop' | 'capture' | 'select' | 'conveyor' | 'spawn' | 'win' | 'lose' | 'tick' | 'plate';

class AudioEngine {
  private ctx: AudioContext | null = null;
  private sfxGain!: GainNode;
  private musicGain!: GainNode;
  private noise!: AudioBuffer;
  private musicTimer: number | null = null;
  private nextBeatTime = 0;
  private beat = 0;

  musicOn = localStorage.getItem('music') !== 'off';
  sfxOn = localStorage.getItem('sfx') !== 'off';

  /** Precisa ser chamado dentro de um gesto do usuário (clique). */
  unlock() {
    if (!this.ctx) {
      const ctx = new AudioContext();
      this.ctx = ctx;
      const master = ctx.createDynamicsCompressor();
      master.connect(ctx.destination);
      this.sfxGain = ctx.createGain();
      this.sfxGain.gain.value = 0.8;
      this.sfxGain.connect(master);
      // trilha passa por um passa-baixa para soar "abafada"/lo-fi
      const lofi = ctx.createBiquadFilter();
      lofi.type = 'lowpass';
      lofi.frequency.value = 2200;
      lofi.connect(master);
      this.musicGain = ctx.createGain();
      this.musicGain.gain.value = 0;
      this.musicGain.connect(lofi);
      this.noise = this.makeNoise(2);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    if (this.musicOn) this.startMusic();
  }

  setMusic(on: boolean) {
    this.musicOn = on;
    localStorage.setItem('music', on ? 'on' : 'off');
    if (!this.ctx) return;
    if (on) this.startMusic();
    else this.stopMusic();
  }

  setSfx(on: boolean) {
    this.sfxOn = on;
    localStorage.setItem('sfx', on ? 'on' : 'off');
  }

  // ---------- efeitos ----------

  play(name: Sfx) {
    const ctx = this.ctx;
    if (!ctx || !this.sfxOn) return;
    const t = ctx.currentTime + 0.005;
    switch (name) {
      case 'land': // "toc" de madeira
        this.tone(t, 210, 0.09, 0.5, 'sine', 120);
        this.noiseHit(t, 0.04, 0.25, 'bandpass', 1800);
        break;
      case 'drop':
        this.tone(t, 160, 0.12, 0.45, 'sine', 90);
        this.noiseHit(t, 0.05, 0.2, 'bandpass', 1400);
        break;
      case 'capture': // "puf"
        this.tone(t, 140, 0.14, 0.4, 'triangle', 60);
        this.noiseHit(t, 0.28, 0.35, 'lowpass', 900, 200);
        break;
      case 'plate': // "tlim" de porcelana empilhando
        this.tone(t, 2350, 0.35, 0.1, 'sine');
        this.tone(t, 3520, 0.22, 0.05, 'sine');
        this.noiseHit(t, 0.015, 0.12, 'highpass', 5000);
        break;
      case 'select':
        this.tone(t, 700, 0.05, 0.12, 'sine');
        break;
      case 'tick':
        this.noiseHit(t, 0.02, 0.15, 'highpass', 3000);
        break;
      case 'conveyor': { // ronco mecânico + cliques dos rolos
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(55, t);
        o.frequency.linearRampToValueAtTime(75, t + 0.3);
        o.frequency.linearRampToValueAtTime(50, t + 0.65);
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = 380;
        const g = this.env(t, 0.65, 0.22, 0.08);
        o.connect(f).connect(g).connect(this.sfxGain);
        o.start(t);
        o.stop(t + 0.7);
        for (let i = 0; i < 6; i++) this.noiseHit(t + 0.05 + i * 0.1, 0.025, 0.12, 'bandpass', 2500);
        break;
      }
      case 'spawn': // "plim" subindo
        this.tone(t, 880, 0.25, 0.18, 'sine');
        this.tone(t + 0.08, 1320, 0.3, 0.14, 'sine');
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(t + i * 0.11, f, 0.45, 0.2, 'triangle'));
        break;
      case 'lose':
        [392, 330, 262].forEach((f, i) => this.tone(t + i * 0.16, f, 0.5, 0.2, 'triangle'));
        break;
    }
  }

  private env(t: number, dur: number, peak: number, attack = 0.005): GainNode {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    return g;
  }

  private tone(t: number, freq: number, dur: number, vol: number, type: OscillatorType, endFreq?: number, out?: AudioNode) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    o.connect(this.env(t, dur, vol)).connect(out ?? this.sfxGain);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noiseHit(t: number, dur: number, vol: number, type: BiquadFilterType, freq: number, endFreq?: number, out?: AudioNode) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (endFreq) f.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    src.connect(f).connect(this.env(t, dur, vol, 0.003)).connect(out ?? this.sfxGain);
    src.start(t, Math.random());
    src.stop(t + dur + 0.02);
  }

  private makeNoise(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  // ---------- música lo-fi ----------

  private crackle: AudioBufferSourceNode | null = null;

  private startMusic() {
    const ctx = this.ctx!;
    if (this.musicTimer !== null) return;
    this.musicGain.gain.cancelScheduledValues(ctx.currentTime);
    this.musicGain.gain.setTargetAtTime(0.32, ctx.currentTime, 0.8);
    this.nextBeatTime = ctx.currentTime + 0.1;
    this.beat = 0;
    this.musicTimer = window.setInterval(() => this.schedule(), 100);

    // chiado de vinil: ruído quase mudo com estalinhos esparsos
    const buf = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) {
      d[i] = (Math.random() * 2 - 1) * 0.012;
      if (Math.random() < 0.00025) d[i] = (Math.random() * 2 - 1) * 0.5;
    }
    this.crackle = ctx.createBufferSource();
    this.crackle.buffer = buf;
    this.crackle.loop = true;
    this.crackle.connect(this.musicGain);
    this.crackle.start();
  }

  private stopMusic() {
    if (this.musicTimer !== null) clearInterval(this.musicTimer);
    this.musicTimer = null;
    const ctx = this.ctx!;
    this.musicGain.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
    this.crackle?.stop(ctx.currentTime + 1);
    this.crackle = null;
  }

  // Fmaj7 – Em7 – Dm7 – Cmaj7, 72 BPM, 1 acorde por compasso
  private readonly chords = [
    [53, 57, 60, 64],
    [52, 55, 59, 62],
    [50, 53, 57, 60],
    [48, 52, 55, 59],
  ];
  private readonly scale = [72, 74, 76, 79, 81, 84]; // pentatônica de dó, uma oitava acima
  private readonly bpm = 72;

  private schedule() {
    const ctx = this.ctx!;
    const eighth = 60 / this.bpm / 2;
    while (this.nextBeatTime < ctx.currentTime + 0.4) {
      const step = this.beat % 32; // 32 colcheias = 4 compassos
      const swing = step % 2 === 1 ? eighth * 0.16 : 0;
      const t = this.nextBeatTime + swing;
      const chord = this.chords[Math.floor(step / 8)];
      const out = this.musicGain;
      const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

      if (step % 8 === 0) {
        // acorde em "piano elétrico" suave
        chord.forEach((n, i) => {
          this.tone(t + i * 0.025, midi(n), eighth * 7.5, 0.06, 'sine', undefined, out);
          this.tone(t + i * 0.025, midi(n) * 2.001, eighth * 3, 0.012, 'sine', undefined, out);
        });
        this.tone(t, midi(chord[0] - 12), eighth * 6, 0.12, 'triangle', undefined, out); // baixo
      }
      if (step % 8 === 5) this.tone(t, midi(chord[0] - 12), eighth * 2, 0.08, 'triangle', undefined, out);
      // melodia esparsa
      if (step % 2 === 0 && Math.random() < 0.22) {
        const n = this.scale[Math.floor(Math.random() * this.scale.length)];
        this.tone(t, midi(n), eighth * 2.5, 0.035, 'sine', undefined, out);
      }
      // bateria preguiçosa
      if (step % 8 === 0 || step % 8 === 5) this.tone(t, 110, 0.22, 0.35, 'sine', 40, out); // bumbo
      if (step % 8 === 4) this.noiseHit(t, 0.16, 0.08, 'bandpass', 1500, undefined, out); // caixa
      if (step % 2 === 1 || Math.random() < 0.3) this.noiseHit(t, 0.03, 0.025, 'highpass', 7000, undefined, out); // chimbal

      this.nextBeatTime += eighth;
      this.beat++;
    }
  }
}

export const audio = new AudioEngine();
