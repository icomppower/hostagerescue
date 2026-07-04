// Procedural Web Audio SFX — zero assets.
var AudioFx = (function () {
  var ac = null, master = null;
  function ensure() {
    if (ac) return true;
    try {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain();
      master.gain.value = 0.4;
      master.connect(ac.destination);
    } catch (e) { return false; }
    return true;
  }
  function now() { return ac.currentTime; }

  function noiseBuf(dur) {
    var n = Math.floor(ac.sampleRate * dur);
    var buf = ac.createBuffer(1, n, ac.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }
  function playNoise(dur, type, freq, gain, decay) {
    var src = ac.createBufferSource();
    src.buffer = noiseBuf(dur);
    var f = ac.createBiquadFilter();
    f.type = type; f.frequency.value = freq;
    var g = ac.createGain();
    g.gain.setValueAtTime(gain, now());
    g.gain.exponentialRampToValueAtTime(0.001, now() + decay);
    src.connect(f); f.connect(g); g.connect(master);
    src.start();
  }
  function tone(type, f0, f1, dur, gain) {
    var o = ac.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, now());
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, now() + dur);
    var g = ac.createGain();
    g.gain.setValueAtTime(gain, now());
    g.gain.exponentialRampToValueAtTime(0.001, now() + dur);
    o.connect(g); g.connect(master);
    o.start(); o.stop(now() + dur + 0.02);
  }

  function play(ev) {
    if (!ensure()) return;
    if (ac.state === 'suspended') ac.resume();
    switch (ev.k) {
      case 'shot':
        if (ev.sup) playNoise(0.06, 'lowpass', 900, 0.25, 0.07);
        else { playNoise(0.09, 'highpass', 600, 0.6, 0.10); tone('square', 160, 60, 0.08, 0.15); }
        break;
      case 'boom':
        playNoise(0.5, 'lowpass', 300, 1.0, 0.5);
        tone('sine', 110, 35, 0.5, 0.6);
        break;
      case 'flash':
        tone('sine', 3200, 2400, 0.35, 0.4);
        playNoise(0.2, 'highpass', 2000, 0.5, 0.25);
        break;
      case 'kick':
        playNoise(0.09, 'lowpass', 220, 0.8, 0.12);
        break;
      case 'glass':
        playNoise(0.25, 'bandpass', 4200, 0.5, 0.3);
        break;
      case 'door':
        playNoise(0.05, 'lowpass', 500, 0.15, 0.08);
        break;
      case 'alarm':
        tone('square', 620, null, 0.14, 0.12);
        setTimeout(function () { tone('square', 470, null, 0.14, 0.12); }, 170);
        setTimeout(function () { tone('square', 620, null, 0.14, 0.12); }, 340);
        break;
      case 'radio':
        tone('square', 950, 700, 0.07, 0.08);
        break;
      case 'spot':
        tone('sawtooth', 300, 500, 0.12, 0.10);
        break;
      case 'warn':
        tone('square', 880, null, 0.1, 0.12);
        setTimeout(function () { tone('square', 880, null, 0.1, 0.12); }, 150);
        break;
      case 'hit':
        playNoise(0.05, 'lowpass', 350, 0.4, 0.07);
        break;
      case 'throw':
        playNoise(0.05, 'highpass', 1500, 0.08, 0.06);
        break;
      case 'rescue':
        tone('sine', 520, null, 0.1, 0.15);
        setTimeout(function () { tone('sine', 780, null, 0.16, 0.15); }, 110);
        break;
      case 'lose':
        tone('sawtooth', 220, 80, 0.8, 0.2);
        break;
      case 'win':
        tone('sine', 520, null, 0.12, 0.15);
        setTimeout(function () { tone('sine', 660, null, 0.12, 0.15); }, 130);
        setTimeout(function () { tone('sine', 880, null, 0.25, 0.15); }, 260);
        break;
    }
  }
  return { play: play, ensure: ensure };
})();
