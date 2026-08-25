/**
 * Music playback plus a handful of chip sounds synthesised on the fly, so the
 * only audio asset the game ships is the background track.
 */
export class AudioKit {
  constructor(musicEl) {
    this.music = musicEl;
    this.ctx = null;
    this.fxGain = null;
    this.musicVolume = 0.45;
    this.fxVolume = 0.6;
    this.music.loop = true;
    this.music.volume = this.musicVolume;
  }

  /** Must run inside a user gesture — browsers block audio before one. */
  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        this.ctx = new Ctx();
        this.fxGain = this.ctx.createGain();
        this.fxGain.gain.value = this.fxVolume;
        this.fxGain.connect(this.ctx.destination);
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    const p = this.music.play();
    if (p && p.catch) p.catch(() => { /* autoplay refused; slider still works */ });
  }

  setMusicVolume(v) {
    this.musicVolume = v;
    this.music.volume = v;
    if (v > 0 && this.music.paused) {
      const p = this.music.play();
      if (p && p.catch) p.catch(() => { /* noop */ });
    }
  }

  setFxVolume(v) {
    this.fxVolume = v;
    if (this.fxGain) this.fxGain.gain.value = v;
  }

  /** One oscillator sweep with a short percussive envelope. */
  _blip({ type = 'square', from, to = from, dur = 0.08, at = 0, gain = 0.5 }) {
    if (!this.ctx || this.fxVolume <= 0) return;
    const t0 = this.ctx.currentTime + at;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t0);
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t0 + dur);
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(env);
    env.connect(this.fxGain);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  /** Filtered white noise, for the splashy part of a death. */
  _noise({ dur = 0.25, at = 0, gain = 0.25, freq = 900 }) {
    if (!this.ctx || this.fxVolume <= 0) return;
    const t0 = this.ctx.currentTime + at;
    const frames = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, frames, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq, t0);
    filter.frequency.exponentialRampToValueAtTime(180, t0 + dur);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(gain, t0);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(env);
    env.connect(this.fxGain);
    src.start(t0);
    src.stop(t0 + dur);
  }

  play(name) {
    if (!this.ctx) return;
    switch (name) {
      case 'eat': // bright upward pip
        this._blip({ type: 'square', from: 740, to: 1220, dur: 0.07, gain: 0.4 });
        this._blip({ type: 'square', from: 1480, to: 1960, dur: 0.05, at: 0.05, gain: 0.18 });
        break;
      case 'portal': // shimmering arpeggio
        this._blip({ type: 'triangle', from: 420, to: 620, dur: 0.07, gain: 0.35 });
        this._blip({ type: 'triangle', from: 700, to: 900, dur: 0.07, at: 0.06, gain: 0.35 });
        this._blip({ type: 'triangle', from: 1100, to: 1500, dur: 0.1, at: 0.12, gain: 0.3 });
        break;
      case 'death': // tumble down into a splash
        this._blip({ type: 'square', from: 420, to: 70, dur: 0.38, gain: 0.45 });
        this._noise({ dur: 0.3, at: 0.04, gain: 0.22, freq: 1100 });
        break;
      case 'kill': // little fanfare for taking somebody out
        this._blip({ type: 'square', from: 660, to: 660, dur: 0.07, gain: 0.4 });
        this._blip({ type: 'square', from: 880, to: 880, dur: 0.07, at: 0.07, gain: 0.4 });
        this._blip({ type: 'square', from: 1320, to: 1320, dur: 0.16, at: 0.14, gain: 0.42 });
        break;
      case 'spawn': // back in the water
        this._blip({ type: 'sine', from: 380, to: 760, dur: 0.14, gain: 0.32 });
        break;
      case 'door': // slipping between rooms
        this._blip({ type: 'sine', from: 300, to: 460, dur: 0.06, gain: 0.16 });
        break;
      default:
        break;
    }
  }
}
