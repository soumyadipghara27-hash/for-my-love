(function () {
  const introScreen = document.getElementById('intro-screen');
  const wordRain = window.LoveSpace.createWordRain(document.getElementById('word-rain-canvas'));
  const hudTop = document.getElementById('hud-top');
  const hudBottom = document.getElementById('hud-bottom');
  const hudPhase = document.getElementById('hud-phase');
  const hudTimer = document.getElementById('hud-timer');
  const hudZoom = document.getElementById('hud-zoom');
  const poeticLine = document.getElementById('poetic-line');
  const errorToast = document.getElementById('error-toast');

  const btnBegin = document.getElementById('btn-begin');
  const btnReplay = document.getElementById('btn-replay');
  const btnZoom = document.getElementById('btn-zoom');
  const btnSound = document.getElementById('btn-sound');

  const captions = window.LoveConfig.captions;
  let capIdx = -1;

  const phaseLabels = {
    1: 'Gathering every word I feel for you…',
    2: 'And then my heart burst into light',
    3: 'Every feeling returning to you',
    4: 'Move gently for color  ·  Scroll to read'
  };

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  function rotateCaption() {
    poeticLine.style.opacity = '0';
    setTimeout(() => {
      poeticLine.textContent = captions[capIdx % captions.length];
      poeticLine.style.opacity = '1';
      capIdx++;
    }, 450);
  }

  function onHudUpdate(phase, elapsed, zoom) {
    hudPhase.textContent = phaseLabels[phase] || '';
    const duration = window.LoveAudio.getDuration();
    hudTimer.textContent = `${formatTime(elapsed)} / ${formatTime(duration)}`;
    if (zoom > 1.05) {
      hudZoom.textContent = `${zoom.toFixed(1)}×`;
      hudZoom.classList.add('is-active');
    } else {
      hudZoom.textContent = '';
      hudZoom.classList.remove('is-active');
    }
    if (phase === 4) {
      const zoomed = zoom > 1.05;
      btnZoom.textContent = zoomed ? 'Zoom Out' : 'Zoom In';
      btnZoom.classList.toggle('active', zoomed);
    }

    const section = Math.max(0, Math.min(captions.length - 1, Math.floor((elapsed / duration) * captions.length)));
    if (section !== capIdx) {
      capIdx = section;
      poeticLine.style.opacity = '0';
      setTimeout(() => {
        poeticLine.textContent = captions[section];
        poeticLine.style.opacity = '1';
      }, 220);
    }
  }

  window.addEventListener('DOMContentLoaded', () => {
    wordRain.start();
    window.LoveEngine.init(onHudUpdate, () => {}, () => {
      errorToast.textContent = 'Photo load error! দয়া করে "assets/photo.jpg" ফাইলটি চেক করো এবং VS Code Live Server দিয়ে ওপেন করো.';
      errorToast.classList.remove('hidden');
    });

    btnBegin.addEventListener('click', () => {
      wordRain.stop();
      introScreen.classList.add('fade-out');
      window.LoveAudio.resume();
      window.LoveAudio.start();
      window.LoveEngine.startShow();

      setTimeout(() => {
        hudTop.classList.remove('hidden');
        hudBottom.classList.remove('hidden');
        rotateCaption();
      }, 900);
    });

    btnReplay.addEventListener('click', () => {
      btnZoom.classList.remove('active');
      btnZoom.textContent = 'Zoom In';
      capIdx = -1;
      window.LoveAudio.restart();
      window.LoveEngine.startShow();
    });

    btnZoom.addEventListener('click', () => {
      const zoomed = window.LoveEngine.toggleZoom();
      btnZoom.classList.toggle('active', zoomed);
      btnZoom.textContent = zoomed ? 'Zoom Out' : 'Zoom In';
    });

    btnSound.addEventListener('click', () => {
      const isOn = window.LoveAudio.toggleMute();
      btnSound.textContent = `Sound: ${isOn ? 'On' : 'Off'}`;
    });
  });
})();
