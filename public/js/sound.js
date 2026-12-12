// Procedural Web Audio API sound effects for Dalmuti
const SoundFX = (() => {
  let ctx = null;
  let enabled = true;

  function getCtx() {
    if (!enabled) return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playTone(freq, duration, type = 'sine', volume = 0.12, delay = 0) {
    const audio = getCtx();
    if (!audio) return;
    const now = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  return {
    isEnabled() {
      return enabled;
    },
    toggle() {
      enabled = !enabled;
      return enabled;
    },
    select() {
      playTone(540, 0.06, 'triangle', 0.07);
    },
    cardPlay(count = 1) {
      const n = Math.min(count, 4);
      for (let i = 0; i < n; i++) {
        playTone(300 + i * 70, 0.09, 'triangle', 0.11, i * 0.045);
      }
    },
    pass() {
      playTone(240, 0.12, 'sine', 0.08);
      playTone(190, 0.14, 'sine', 0.06, 0.06);
    },
    trickWin() {
      playTone(523.25, 0.14, 'triangle', 0.1, 0);
      playTone(659.25, 0.18, 'triangle', 0.1, 0.09);
    },
    yourTurn() {
      playTone(523.25, 0.11, 'triangle', 0.12, 0);
      playTone(659.25, 0.12, 'triangle', 0.13, 0.08);
      playTone(1046.5, 0.24, 'triangle', 0.15, 0.16);
    },
    tax() {
      playTone(784, 0.12, 'sine', 0.09, 0);
      playTone(1046.5, 0.18, 'sine', 0.09, 0.1);
    },
    revolution() {
      playTone(220, 0.25, 'sawtooth', 0.09, 0);
      playTone(330, 0.25, 'sawtooth', 0.09, 0.14);
      playTone(440, 0.35, 'sawtooth', 0.1, 0.28);
      playTone(554.37, 0.5, 'triangle', 0.12, 0.42);
    },
    roundEnd() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, idx) => playTone(f, 0.25, 'triangle', 0.1, idx * 0.11));
    },
  };
})();
