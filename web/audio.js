(function (root) {
  "use strict";

  function FocusAudioEngine() {
    this.ctx = null;
    this.noiseSource = null;
    this.noiseGain = null;
    this.soundEnabled = true;
    this.ambientEnabled = false;
  }

  FocusAudioEngine.prototype._ensureCtx = function () {
    if (!this.ctx) {
      const AudioCtx = root.AudioContext || root.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(function () {});
    }
    return this.ctx;
  };

  FocusAudioEngine.prototype.playChime = function (isBreak) {
    if (!this.soundEnabled) return;
    const ctx = this._ensureCtx();
    if (!ctx) return;

    const notes = isBreak ? [523.25, 659.25, 783.99] : [440, 554.37, 659.25, 880];
    const now = ctx.currentTime;

    notes.forEach(function (freq, idx) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + idx * 0.13;
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.14, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.65);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.7);
    });
  };

  FocusAudioEngine.prototype.playTickConfirm = function () {
    if (!this.soundEnabled) return;
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  };

  FocusAudioEngine.prototype.setAmbientNoise = function (enabled) {
    this.ambientEnabled = Boolean(enabled);
    const ctx = this.ambientEnabled ? this._ensureCtx() : this.ctx;
    if (!ctx) return false;

    if (this.ambientEnabled && !this.noiseSource) {
      const bufferSize = ctx.sampleRate * 2;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.025 * white) / 1.025;
        lastOut = data[i];
        data[i] *= 2.8;
      }

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 340;

      const gain = ctx.createGain();
      gain.gain.value = 0.0;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start();

      this.noiseSource = src;
      this.noiseGain = gain;
    }

    if (this.noiseGain) {
      this.noiseGain.gain.setTargetAtTime(
        this.ambientEnabled ? 0.12 : 0.0,
        ctx.currentTime,
        0.2
      );
    }

    return this.ambientEnabled;
  };

  root.FocusAudio = new FocusAudioEngine();
})(window);
