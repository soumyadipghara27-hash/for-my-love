window.LoveAudio = (function () {
  const cfg = window.LoveConfig;
  const audio = new Audio(cfg.songSrc);
  audio.loop = false;
  audio.preload = 'auto';
  audio.volume = 1;

  const TARGET_VOLUME = 0.78;
  let isMuted = false;
  let isStarted = false;
  let audioReady = false;
  let fallbackStart = 0;
  let fadeTimer = null;
  let tailTimer = null;
  let tailFadeStarted = false;
  let songDuration = cfg.expectedSongDuration || 35.0;
  let detectedDropSec = null;
  let activeBlastSec = null;
  const timeline = { duration: 35, blast: 10, phase2End: 11.35, magnetEnd: 15.85 };
  let lastAudioTime = 0;
  let lastPerfNow = 0;
  let audioClockCorrection = 0;
  let audioClockAnchored = false;

  let audioContext = null;
  let mediaSource = null;
  let analyser = null;
  let gainNode = null;
  let mediaConnected = false;
  let frequencyData = null;
  let smoothedEnergy = { bass: 0, mid: 0, treble: 0, overall: 0 };

  function showToast(message) {
    let toast = document.getElementById('love-beat-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'love-beat-toast';
      toast.style.cssText = 'position:fixed;left:50%;bottom:92px;z-index:50;transform:translateX(-50%);padding:8px 12px;border:1px solid rgba(236,201,123,.38);background:rgba(2,2,4,.82);color:#f4eee6;font:10px Cormorant Garamond,serif;letter-spacing:.2px;opacity:0;transition:opacity .35s ease;pointer-events:none;white-space:nowrap';
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.opacity = '1';
    clearTimeout(toast.hideTimer);
    toast.hideTimer = setTimeout(() => { toast.style.opacity = '0'; }, 2000);
  }

  function setGainTarget(value, durationSeconds) {
    if (!gainNode || !audioContext) {
      audio.volume = isMuted ? 0 : value;
      return;
    }
    gainNode.gain.cancelScheduledValues(audioContext.currentTime);
    gainNode.gain.setTargetAtTime(isMuted ? 0 : value, audioContext.currentTime, durationSeconds);
  }

  function fadeVolume(value, durationSeconds) {
    clearInterval(fadeTimer);
    const steps = 24;
    const startValue = gainNode ? gainNode.gain.value : audio.volume;
    const delta = (value - startValue) / steps;
    let step = 0;
    fadeTimer = setInterval(() => {
      step++;
      const next = startValue + delta * step;
      if (gainNode && audioContext) {
        gainNode.gain.cancelScheduledValues(audioContext.currentTime);
        gainNode.gain.setValueAtTime(isMuted ? 0 : Math.max(0, next), audioContext.currentTime);
      } else {
        audio.volume = isMuted ? 0 : Math.max(0, next);
      }
      if (step >= steps) clearInterval(fadeTimer);
    }, (durationSeconds * 1000) / steps);
  }

  function initAudioGraph() {
    try {
      if (!audioContext) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return false;
        audioContext = new AudioCtx();
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.84;
        frequencyData = new Uint8Array(analyser.frequencyBinCount);
        gainNode = audioContext.createGain();
        gainNode.gain.value = 0;

        if (!mediaConnected) {
          mediaSource = audioContext.createMediaElementSource(audio);
          mediaSource.connect(analyser);
          analyser.connect(gainNode);
          gainNode.connect(audioContext.destination);
          mediaConnected = true;
        }
      }
      if (audioContext.state === 'suspended') {
        audioContext.resume().catch(() => {});
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function sampleRms(view, startIndex, endIndex) {
    let sum = 0;
    let count = 0;
    for (let i = startIndex; i < endIndex; i++) {
      const value = view[i] / 32768;
      sum += value * value;
      count++;
    }
    return count ? Math.sqrt(sum / count) : 0;
  }

  async function decodeAndDetectDrop() {
    if (!cfg.autoDetectDrop) return;
    try {
      const response = await fetch(cfg.songSrc);
      if (!response.ok) throw new Error('Song fetch failed');
      const arrayBuffer = await response.arrayBuffer();
      if (!audioContext) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) audioContext = new AudioCtx();
      }
      if (!audioContext) return;
      const decoded = await audioContext.decodeAudioData(arrayBuffer.slice(0));
      const channel = decoded.getChannelData(0);
      const sampleRate = decoded.sampleRate;
      const windowSize = Math.round(sampleRate * 0.075);
      const hopSize = Math.round(sampleRate * 0.05);
      const startWindow = Math.floor(6.5 * sampleRate);
      const endWindow = Math.min(channel.length, Math.floor(9.2 * sampleRate));
      let previousRms = 0;
      let bestScore = -Infinity;
      let bestTime = null;

      for (let offset = startWindow; offset + windowSize < endWindow; offset += hopSize) {
        let sum = 0;
        let count = 0;
        for (let i = offset; i < offset + windowSize; i += 16) {
          const value = channel[i];
          sum += value * value;
          count++;
        }
        const rms = count ? Math.sqrt(sum / count) : 0;
        const flux = Math.max(0, rms - previousRms);
        const lowMidBias = 0.72 + 0.28 * Math.sin((offset / sampleRate) * 0.19);
        const score = rms * 0.58 + flux * 1.65 * lowMidBias;
        if (score > bestScore) {
          bestScore = score;
          bestTime = offset / sampleRate;
        }
        previousRms = rms;
      }

      if (bestTime !== null) {
        detectedDropSec = Math.max(6.5, Math.min(9.2, bestTime));
        console.log(`[AudioSync] Duration: ${songDuration.toFixed(2)}s | Active Blast Drop: ${getActiveBlastSec().toFixed(2)}s`);
      }
    } catch (_) {
      detectedDropSec = null;
    }
  }

  function getDuration() {
    if (Number.isFinite(audio.duration) && audio.duration > 1) return audio.duration;
    return cfg.expectedSongDuration || 35.0;
  }

  function getActiveBlastSec() {
    const savedOverride = localStorage.getItem('love_portrait_blast_time');
    const localOverride = savedOverride === null ? null : Number(savedOverride);
    if (cfg.manualBlastTime !== null && Number.isFinite(cfg.manualBlastTime)) return cfg.manualBlastTime;
    if (localOverride !== null && Number.isFinite(localOverride)) return localOverride;
    if (detectedDropSec !== null) return detectedDropSec;
    return cfg.timings.blastTime;
  }

  function getMasterTime() {
    const duration = getDuration();
    if (audioReady && audio.currentTime >= 0) {
      const perfNow = performance.now();
      const currentAudioTime = audio.currentTime;
      if (audio.paused) {
        lastAudioTime = currentAudioTime;
        lastPerfNow = perfNow;
        audioClockCorrection = 0;
        audioClockAnchored = true;
        return Math.max(0, Math.min(duration, currentAudioTime + (cfg.audioOffsetMs || 0) / 1000));
      }
      if (!audioClockAnchored) {
        lastAudioTime = currentAudioTime;
        lastPerfNow = perfNow;
        audioClockCorrection = 0;
        audioClockAnchored = true;
      } else if (currentAudioTime !== lastAudioTime) {
        const predicted = lastAudioTime + (perfNow - lastPerfNow) / 1000;
        const drift = currentAudioTime - predicted;
        const correctionBlend = Math.abs(drift) > 0.09 ? 0.35 : 0.12;
        audioClockCorrection += drift * correctionBlend;
        lastAudioTime = currentAudioTime;
        lastPerfNow = perfNow;
      }
      const interpolated = lastAudioTime + (perfNow - lastPerfNow) / 1000 + audioClockCorrection;
      audioClockCorrection *= 0.88;
      const nudge = (cfg.audioOffsetMs || 0) / 1000;
      return Math.max(0, Math.min(duration, interpolated + nudge));
    }
    if (isStarted) {
      return Math.max(0, Math.min(duration, (performance.now() - fallbackStart) / 1000));
    }
    return 0;
  }

  function getTimeline() {
    const duration = getDuration();
    const storedOverride = localStorage.getItem('love_portrait_blast_time');
    const hasManualOverride = (cfg.manualBlastTime !== null && Number.isFinite(cfg.manualBlastTime))
      || (storedOverride !== null && Number.isFinite(Number(storedOverride)));
    const activeBlast = getActiveBlastSec();
    const blast = hasManualOverride
      ? Math.max(0, Math.min(duration, activeBlast))
      : Math.max(6.5, Math.min(9.2, duration - 8.0, activeBlast));
    const phase2End = Math.min(duration, blast + cfg.timings.blastDuration);
    timeline.duration = duration;
    timeline.blast = blast;
    timeline.phase2End = phase2End;
    timeline.magnetEnd = Math.min(duration, phase2End + cfg.timings.implosionDuration);
    return timeline;
  }

  function averageFrequency(start, end) {
    let sum = 0;
    const safeEnd = Math.min(end, frequencyData.length);
    for (let i = start; i < safeEnd; i++) sum += frequencyData[i];
    return safeEnd > start ? sum / (safeEnd - start) / 255 : 0;
  }

  function getEnergy() {
    if (isMuted || !analyser || !frequencyData) {
      smoothedEnergy.bass *= 0.82;
      smoothedEnergy.mid *= 0.82;
      smoothedEnergy.treble *= 0.82;
      smoothedEnergy.overall *= 0.82;
      return smoothedEnergy;
    }

    analyser.getByteFrequencyData(frequencyData);
    const bass = averageFrequency(1, 12);
    const mid = averageFrequency(12, 48);
    const treble = averageFrequency(48, 96);
    const overall = (bass * 0.48 + mid * 0.38 + treble * 0.14);
    smoothedEnergy.bass += (bass - smoothedEnergy.bass) * 0.18;
    smoothedEnergy.mid += (mid - smoothedEnergy.mid) * 0.18;
    smoothedEnergy.treble += (treble - smoothedEnergy.treble) * 0.18;
    smoothedEnergy.overall += (overall - smoothedEnergy.overall) * 0.18;

    smoothedEnergy.bass = Math.max(0, Math.min(1, smoothedEnergy.bass));
    smoothedEnergy.mid = Math.max(0, Math.min(1, smoothedEnergy.mid));
    smoothedEnergy.treble = Math.max(0, Math.min(1, smoothedEnergy.treble));
    smoothedEnergy.overall = Math.max(0, Math.min(1, smoothedEnergy.overall));
    return smoothedEnergy;
  }

  function start(resetToStart) {
    try {
      initAudioGraph();
      if (resetToStart || !isStarted) {
        audio.currentTime = 0;
        fallbackStart = performance.now();
        audioClockAnchored = false;
        audioClockCorrection = 0;
      }
      isStarted = true;
      setGainTarget(isMuted ? 0 : 0.0001, 0);
      const playPromise = audio.play();
      if (playPromise !== undefined) {
        playPromise.then(() => {
          audioReady = true;
          lastAudioTime = audio.currentTime;
          lastPerfNow = performance.now();
          audioClockCorrection = 0;
          audioClockAnchored = true;
          songDuration = getDuration();
          activeBlastSec = getActiveBlastSec();
          fadeVolume(isMuted ? 0 : TARGET_VOLUME, 0.45);
          startTailFade();
          if (!detectedDropSec) decodeAndDetectDrop();
        }).catch(() => {
          audioReady = false;
          fallbackStart = performance.now();
        });
      }
    } catch (_) {
      audioReady = false;
      fallbackStart = performance.now();
    }
  }

  function restart() {
    clearInterval(tailTimer);
    tailFadeStarted = false;
    audioReady = false;
    Object.keys(smoothedEnergy).forEach((key) => { smoothedEnergy[key] = 0; });
    start(true);
  }

  function startTailFade() {
    clearInterval(tailTimer);
    tailFadeStarted = false;
    tailTimer = setInterval(() => {
      const duration = getDuration();
      if (!tailFadeStarted && getMasterTime() >= duration - 2.0) {
        tailFadeStarted = true;
        setGainTarget(isMuted ? 0 : 0.0001, 1.8);
      }
    }, 80);
  }

  function resume() {
    initAudioGraph();
  }

  function toggleMute() {
    isMuted = !isMuted;
    if (isMuted) setGainTarget(0, 0.35);
    else {
      if (audio.paused) audio.play().catch(() => {});
      setGainTarget(TARGET_VOLUME, 0.6);
    }
    return !isMuted;
  }

  audio.addEventListener('loadedmetadata', () => {
    songDuration = getDuration();
    activeBlastSec = getActiveBlastSec();
    console.log(`[AudioSync] Duration: ${songDuration.toFixed(2)}s | Active Blast Drop: ${activeBlastSec.toFixed(2)}s`);
  });

  audio.addEventListener('ended', () => {
    clearInterval(tailTimer);
    setGainTarget(0, 1.0);
    window.dispatchEvent(new CustomEvent('lovePortrait:songEnded'));
  });

  document.addEventListener('keydown', (event) => {
    if (event.key && event.key.toLowerCase() === 'd') {
      if (!isStarted) return;
      const value = getMasterTime();
      localStorage.setItem('love_portrait_blast_time', String(value));
      activeBlastSec = value;
      const line = `manualBlastTime: ${value.toFixed(2)}${value === 0 ? '' : ','}`;
      showToast(`Drop synced at ${value.toFixed(2)}s — Replay to feel it`);
      console.log(`[BeatPin] ${line}`);
    }
    if (event.key && event.key.toLowerCase() === 'r') {
      localStorage.removeItem('love_portrait_blast_time');
      activeBlastSec = getActiveBlastSec();
      showToast('Drop pin cleared — auto-detection restored');
      console.log('[BeatPin] Cleared override; restored auto-detection');
    }
  });

  return {
    start,
    restart,
    resume,
    toggleMute,
    getEnergy,
    getMasterTime,
    getDuration,
    getTimeline,
    getActiveBlastSec,
    getDetectedDropSec: () => detectedDropSec
  };
})();
