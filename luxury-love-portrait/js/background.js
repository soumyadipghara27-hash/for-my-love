window.LoveSpace = (function () {
  function createGlowTexture(innerColor, midColor, outerColor) {
    const size = 128;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0.0, innerColor);
    grad.addColorStop(0.32, midColor);
    grad.addColorStop(0.68, outerColor);
    grad.addColorStop(1.0, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function createRingTexture(coreColor, glowColor) {
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    const half = size / 2;
    const grad = g.createRadialGradient(half, half, half * 0.62, half, half, half);
    grad.addColorStop(0.0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.36, 'rgba(0,0,0,0)');
    grad.addColorStop(0.56, glowColor);
    grad.addColorStop(0.68, coreColor);
    grad.addColorStop(0.80, glowColor);
    grad.addColorStop(1.0, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function createStarfield(scene) {
    const spaceGroup = new THREE.Group();
    scene.add(spaceGroup);
    const glowTex = createGlowTexture('rgba(255,248,235,1)', 'rgba(217,138,95,.32)', 'rgba(125,20,40,.08)');

    const starCount = 1200;
    const sPos = new Float32Array(starCount * 3);
    const sCol = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 16 + Math.random() * 52;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      sPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      sPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      sPos[i * 3 + 2] = r * Math.cos(phi);
      const tint = Math.random();
      if (i % 5 === 0) {
        sCol[i * 3] = 0.58;
        sCol[i * 3 + 1] = 0.10;
        sCol[i * 3 + 2] = 0.17;
      } else {
        sCol[i * 3] = 0.96;
        sCol[i * 3 + 1] = 0.94;
        sCol[i * 3 + 2] = 0.88;
      }
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(sCol, 3));
    spaceGroup.add(new THREE.Points(starGeo, new THREE.PointsMaterial({
      size: 0.16, map: glowTex, vertexColors: true, transparent: true,
      opacity: 0.58, blending: THREE.AdditiveBlending, depthWrite: false
    })));

    const nebCount = 600;
    const nPos = new Float32Array(nebCount * 3);
    const nCol = new Float32Array(nebCount * 3);
    for (let i = 0; i < nebCount; i++) {
      const arm = i % 3;
      const radius = 5.5 + Math.pow(Math.random(), 0.9) * 24;
      const angle = radius * 0.28 + arm * Math.PI * 2 / 3 + (Math.random() - 0.5) * 0.9;
      nPos[i * 3] = Math.cos(angle) * radius;
      nPos[i * 3 + 1] = (Math.random() - 0.5) * (2.5 + radius * 0.22);
      nPos[i * 3 + 2] = Math.sin(angle) * radius;
      const warm = Math.random();
      nCol[i * 3] = warm < 0.72 ? 0.23 : 0.49;
      nCol[i * 3 + 1] = warm < 0.72 ? 0.024 : 0.054;
      nCol[i * 3 + 2] = warm < 0.72 ? 0.070 : 0.105;
    }

    const nebGeo = new THREE.BufferGeometry();
    nebGeo.setAttribute('position', new THREE.BufferAttribute(nPos, 3));
    nebGeo.setAttribute('color', new THREE.BufferAttribute(nCol, 3));
    const nebula = new THREE.Points(nebGeo, new THREE.PointsMaterial({
      size: 0.22, map: glowTex, vertexColors: true, transparent: true,
      opacity: 0.10, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    nebula.rotation.x = 0.42;
    nebula.rotation.z = -0.18;
    spaceGroup.add(nebula);

    return { group: spaceGroup, nebula };
  }

  function createWordRain(canvas) {
    const context = canvas.getContext('2d');
    const words = [
      { text: 'Anushka', lang: 'latin' }, { text: 'अनुष्का', lang: 'indic' },
      { text: 'অনুষ্কা', lang: 'indic' }, { text: 'अनुष्का', lang: 'indic' },
      { text: 'અનુષ્કા', lang: 'indic' }, { text: 'అనుష్క', lang: 'indic' },
      { text: 'அனுஷ்கா', lang: 'indic' }, { text: 'ಅನುಷ್ಕಾ', lang: 'indic' },
      { text: 'അനുഷ്ക', lang: 'indic' }, { text: 'I love you', lang: 'latin' },
      { text: 'Love you', lang: 'latin' }, { text: 'ভালোবাসি', lang: 'indic' },
      { text: 'मैं तुमसे प्यार करता हूँ', lang: 'indic' }, { text: 'तुझ्यावर प्रेम आहे', lang: 'indic' },
      { text: 'প্রেম', lang: 'indic' }, { text: 'प्यार', lang: 'indic' },
      { text: '♥', lang: 'symbol' }, { text: '♡', lang: 'symbol' }, { text: '∞', lang: 'symbol' }
    ];
    const drops = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    let running = false;
    let lastFrame = 0;

    function resize() {
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const count = Math.max(40, Math.min(92, Math.round(width / 18)));
      while (drops.length < count) {
        const x = Math.random() * width;
        drops.push({
          x, y: Math.random() * height,
          speed: 13 + Math.random() * 29,
          sway: 3 + Math.random() * 12,
          phase: Math.random() * Math.PI * 2,
          word: words[Math.floor(Math.random() * words.length)],
          size: 12 + Math.random() * 11,
          alpha: 0.18 + Math.random() * 0.30,
          highlight: Math.random() < 0.22
        });
      }
      if (drops.length > count) drops.length = count;
    }

    function draw(now) {
      if (!running) return;
      frame = requestAnimationFrame(draw);
      const dt = lastFrame ? Math.min(0.05, (now - lastFrame) / 1000) : 0.016;
      lastFrame = now;
      context.clearRect(0, 0, width, height);
      for (const drop of drops) {
        drop.y += drop.speed * dt;
        drop.phase += dt * 0.55;
        if (drop.y > height + 36) {
          drop.y = -24 - Math.random() * 180;
          drop.x = Math.random() * width;
          drop.word = words[Math.floor(Math.random() * words.length)];
          drop.size = 12 + Math.random() * 11;
          drop.highlight = Math.random() < 0.22;
        }
        const edgeFade = Math.min(1, (drop.y + 24) / 90, (height + 30 - drop.y) / 110);
        const fade = Math.max(0, edgeFade);
        const glow = drop.highlight ? 7 : 2;
        const tint = drop.highlight
          ? (drop.word.lang === 'symbol' ? '255,77,125' : '236,201,123')
          : '244,238,230';
        context.save();
        context.globalAlpha = drop.alpha * fade;
        context.fillStyle = `rgba(${tint},1)`;
        context.shadowColor = `rgba(${tint},.72)`;
        context.shadowBlur = glow;
        context.font = drop.word.lang === 'latin'
          ? `italic ${drop.size}px "Cormorant Garamond", serif`
          : `${drop.size}px "Noto Sans Devanagari", "Noto Sans Bengali", serif`;
        context.fillText(drop.word.text, drop.x + Math.sin(drop.phase) * drop.sway, drop.y);
        context.restore();
      }
    }

    resize();
    window.addEventListener('resize', resize);
    return {
      start() {
        if (running) return;
        running = true;
        lastFrame = 0;
        frame = requestAnimationFrame(draw);
      },
      stop() {
        running = false;
        cancelAnimationFrame(frame);
        context.clearRect(0, 0, width, height);
      }
    };
  }

  return { createGlowTexture, createRingTexture, createStarfield, createWordRain };
})();
