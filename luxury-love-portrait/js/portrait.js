window.LoveEngine = (function () {
  const canvas = document.getElementById('webgl-canvas');
  const flashEl = document.getElementById('blast-flash');
  const tooltipEl = document.getElementById('word-tooltip');
  const tipLangEl = document.getElementById('tip-lang');
  const tipWordEl = document.getElementById('tip-word');
  const cfg = window.LoveConfig;

  let renderer, scene, camera, spaceRig;
  let planetGroup, eventHorizon, photonHalo, accretionPoints, accretionData;
  let shockRing, magnetHalo, blastCore, emberPoints, infallEmbers, portraitDust;
  let wordSprites = [], portraitMesh, portraitUniforms;
  let faceTargets = [], hairTargets = [], dressTargets = [], wordLookupGrid = [];
  let emberData = [], infallData = [], dustData = [];
  let isReady = false, isRunning = false, currentPhase = 0;
  let lastFrameTime = 0, lastHudUpdate = 0, lastHudPhase = 0;
  let zoomTarget = 1, zoomCurrent = 1, autoZoomCancelled = false;
  let onHudUpdate = null;

  const portraitPlaneSize = 8.4;
  const LOOKUP_COLS = 36;
  const LOOKUP_ROWS = 48;
  const pointer = { ndcX: 0, ndcY: 0, uvX: 0.5, uvY: 0.5, active: false, isDown: false, lastUserMove: -9999 };
  const tourFocus = { x: 0.5, y: 0.5 };
  const tourStops = [
    { x: 0.48, y: 0.74 }, { x: 0.44, y: 0.59 }, { x: 0.58, y: 0.58 },
    { x: 0.52, y: 0.43 }, { x: 0.35, y: 0.24 }, { x: 0.66, y: 0.22 }, { x: 0.50, y: 0.50 }
  ];
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const raycastHits = [];
  const tooltipWorldPosition = new THREE.Vector3();
  const fallbackTimeline = { duration: 35, blast: cfg.timings.blastTime, phase2End: 8.95, magnetEnd: 12.75 };
  const fallbackEnergy = { bass: 0, overall: 0 };
  let tooltipLastX = -1;
  let tooltipLastY = -1;

  function shuffleTargets(targets) {
    for (let i = targets.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [targets[i], targets[j]] = [targets[j], targets[i]];
    }
  }

  function choosePortraitTarget(index, total, faceRatio) {
    const region = index < total * faceRatio
      ? faceTargets
      : ((index - Math.floor(total * faceRatio)) % 2 === 0 ? hairTargets : dressTargets);
    const fallback = region.length ? region : faceTargets;
    return fallback.length
      ? fallback[Math.floor(Math.random() * fallback.length)]
      : { u: 0.505, v: 0.63 };
  }

  function smoothstep(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function sampleTourFocus(progress, target) {
    const scaled = Math.max(0, Math.min(1, progress)) * (tourStops.length - 1);
    const segment = Math.min(tourStops.length - 2, Math.floor(scaled));
    const t = scaled - segment;
    const p0 = tourStops[Math.max(0, segment - 1)];
    const p1 = tourStops[segment];
    const p2 = tourStops[segment + 1];
    const p3 = tourStops[Math.min(tourStops.length - 1, segment + 2)];
    const t2 = t * t;
    const t3 = t2 * t;
    target.x = 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t
      + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2
      + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
    target.y = 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t
      + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2
      + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
  }

  function buildPhotoTexture(img) {
    const size = 1024;
    const maskSize = 256;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d', { willReadFrequently: true });
    const imgRatio = img.width / img.height;
    let drawW, drawH;
    if (imgRatio > 1) {
      drawH = size * cfg.cropZoom;
      drawW = drawH * imgRatio;
    } else {
      drawW = size * cfg.cropZoom;
      drawH = drawW / imgRatio;
    }
    g.drawImage(img, -(drawW - size) * cfg.cropFocusX, -(drawH - size) * cfg.cropFocusY, drawW, drawH);

    const imgData = g.getImageData(0, 0, size, size);
    const d = imgData.data;
    const workCanvas = document.createElement('canvas');
    workCanvas.width = workCanvas.height = maskSize;
    const workContext = workCanvas.getContext('2d', { willReadFrequently: true });
    workContext.imageSmoothingEnabled = true;
    workContext.drawImage(c, 0, 0, maskSize, maskSize);
    const workData = workContext.getImageData(0, 0, maskSize, maskSize).data;
    const pixelCount = maskSize * maskSize;
    const visited = new Uint8Array(pixelCount);
    const queue = new Uint32Array(pixelCount);
    let queueHead = 0;
    let queueTail = 0;

    function canFlood(index) {
      const offset = index * 4;
      const x = index % maskSize;
      const y = Math.floor(index / maskSize);
      const r = workData[offset];
      const green = workData[offset + 1];
      const b = workData[offset + 2];
      const maxC = Math.max(r, green, b);
      const minC = Math.min(r, green, b);
      const lum = 0.299 * r + 0.587 * green + 0.114 * b;
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const nx = x / maskSize;
      const ny = y / maskSize;
      const protectedFace = nx > 0.34 && nx < 0.68 && ny > 0.14 && ny < 0.68;
      const goldenDress = r > 110 && green > 85 && (r - b) > 28;
      return !protectedFace && !goldenDress && lum > 88
        && lum > 92 && sat < 0.34 && (r - b) < 24;
    }

    function addFloodSeed(index) {
      if (!visited[index] && canFlood(index)) {
        visited[index] = 1;
        queue[queueTail++] = index;
      }
    }

    for (let x = 0; x < maskSize; x++) addFloodSeed(x);
    for (let y = 0; y < Math.floor(maskSize * 0.85); y++) {
      addFloodSeed(y * maskSize);
      addFloodSeed(y * maskSize + maskSize - 1);
    }
    while (queueHead < queueTail) {
      const index = queue[queueHead++];
      const x = index % maskSize;
      const y = Math.floor(index / maskSize);
      if (x > 0) addFloodSeed(index - 1);
      if (x + 1 < maskSize) addFloodSeed(index + 1);
      if (y > 0) addFloodSeed(index - maskSize);
      if (y + 1 < maskSize) addFloodSeed(index + maskSize);
    }

    const maskData = workContext.createImageData(maskSize, maskSize);
    for (let i = 0; i < pixelCount; i++) {
      const offset = i * 4;
      maskData.data[offset] = 255;
      maskData.data[offset + 1] = 255;
      maskData.data[offset + 2] = 255;
      maskData.data[offset + 3] = visited[i] ? 0 : 255;
    }
    workContext.putImageData(maskData, 0, 0);

    const horizontal = new Uint8ClampedArray(pixelCount);
    const blurred = new Uint8ClampedArray(pixelCount);
    const blurRadius = 6;
    for (let y = 0; y < maskSize; y++) {
      for (let x = 0; x < maskSize; x++) {
        let sum = 0;
        let count = 0;
        for (let dx = -blurRadius; dx <= blurRadius; dx++) {
          const sampleX = x + dx;
          if (sampleX >= 0 && sampleX < maskSize) {
            sum += maskData.data[(y * maskSize + sampleX) * 4 + 3];
            count++;
          }
        }
        horizontal[y * maskSize + x] = sum / count;
      }
    }
    for (let y = 0; y < maskSize; y++) {
      for (let x = 0; x < maskSize; x++) {
        let sum = 0;
        let count = 0;
        for (let dy = -blurRadius; dy <= blurRadius; dy++) {
          const sampleY = y + dy;
          if (sampleY >= 0 && sampleY < maskSize) {
            sum += horizontal[sampleY * maskSize + x];
            count++;
          }
        }
        blurred[y * maskSize + x] = sum / count;
      }
    }
    const blurredMask = workContext.createImageData(maskSize, maskSize);
    for (let i = 0; i < pixelCount; i++) {
      const offset = i * 4;
      blurredMask.data[offset] = 255;
      blurredMask.data[offset + 1] = 255;
      blurredMask.data[offset + 2] = 255;
      blurredMask.data[offset + 3] = blurred[i];
    }
    workContext.putImageData(blurredMask, 0, 0);

    const upscaledMask = document.createElement('canvas');
    upscaledMask.width = upscaledMask.height = size;
    const maskContext = upscaledMask.getContext('2d', { willReadFrequently: true });
    maskContext.imageSmoothingEnabled = true;
    maskContext.drawImage(workCanvas, 0, 0, size, size);
    const upscaledAlpha = maskContext.getImageData(0, 0, size, size).data;

    faceTargets = [];
    hairTargets = [];
    dressTargets = [];

    for (let y = 0; y < size; y += 4) {
      const yDown = y / size;
      for (let x = 0; x < size; x += 4) {
        const idx = (y * size + x) * 4;
        const alpha = upscaledAlpha[idx + 3] / 255;
        const xNorm = x / size;
        const r = d[idx];
        const green = d[idx + 1];
        const b = d[idx + 2];
        const lum = 0.299 * r + 0.587 * green + 0.114 * b;
        const bottomFade = 1 - smoothstep(0.90, 0.995, yDown);
        const sideFade = smoothstep(0, 0.03, xNorm) * (1 - smoothstep(0.97, 1, xNorm));
        const fadedAlpha = Math.round(alpha * bottomFade * sideFade * 255);
        if (fadedAlpha <= 127) continue;

        const target = { u: xNorm, v: 1 - yDown };
        const isFace = xNorm > 0.25 && xNorm < 0.75 && yDown > 0.12 && yDown < 0.62;
        const isHair = !isFace && yDown < 0.70 && lum < 112;
        if (isFace) faceTargets.push(target);
        else if (isHair) hairTargets.push(target);
        else dressTargets.push(target);
      }
    }

    for (let i = 0; i < d.length; i += 4) {
      const lum = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
      const contrastLum = (lum - 0.5) * 1.08 + 0.5;
      for (let channel = 0; channel < 3; channel++) {
        const normalized = d[i + channel] / 255;
        const contrasted = (normalized - 0.5) * 1.08 + 0.5;
        d[i + channel] = Math.max(0, Math.min(255, (contrastLum + (contrasted - contrastLum) * 1.16) * 255));
      }
      const x = (i / 4) % size;
      const y = Math.floor((i / 4) / size);
      const xNorm = x / size;
      const yDown = y / size;
      const bottomFade = 1 - smoothstep(0.90, 0.995, yDown);
      const sideFade = smoothstep(0, 0.03, xNorm) * (1 - smoothstep(0.97, 1, xNorm));
      d[i + 3] = Math.round(upscaledAlpha[i + 3] * bottomFade * sideFade);
    }
    shuffleTargets(faceTargets);
    shuffleTargets(hairTargets);
    shuffleTargets(dressTargets);
    g.putImageData(imgData, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  function buildTypographyWallTexture() {
    const maxTex = renderer.capabilities.maxTextureSize || 2048;
    const size = window.innerWidth < 680 ? Math.min(2048, maxTex) : Math.min(4096, maxTex);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, size, size);
    wordLookupGrid = new Array(LOOKUP_ROWS * LOOKUP_COLS).fill(cfg.phrases[0]);

    const scale = size / 4096;
    const fontSize = Math.round(34 * scale);
    const rowHeight = Math.round(35 * scale);
    const spaceGap = Math.round(13 * scale);
    g.textBaseline = 'middle';
    let pIdx = 0;
    for (let y = rowHeight * 0.6; y < size; y += rowHeight) {
      let x = -((Math.floor(y / rowHeight) % 3) * 28 * scale);
      while (x < size + 20) {
        const item = cfg.phrases[pIdx++ % cfg.phrases.length];
        const fam = item.lang === 'MARATHI' ? '"Noto Sans Devanagari", sans-serif' : '"Cormorant Garamond", serif';
        let itemSize = item.lang === 'ENGLISH' ? Math.round(fontSize * 1.12) : fontSize;
        g.font = `700 ${itemSize}px ${fam}`;
        while (g.measureText(item.text).width > size * 0.16 && itemSize > 18) {
          itemSize -= 2;
          g.font = `700 ${itemSize}px ${fam}`;
        }
        const w = g.measureText(item.text).width;
        const bright = 225 + (pIdx % 4) * 10;
        g.fillStyle = `rgb(${bright},${bright},${bright})`;
        g.fillText(item.text, x, y);
        const cStart = Math.max(0, Math.floor((x / size) * LOOKUP_COLS));
        const cEnd = Math.min(LOOKUP_COLS - 1, Math.floor(((x + w) / size) * LOOKUP_COLS));
        const rIdx = Math.max(0, Math.min(LOOKUP_ROWS - 1, Math.floor((1 - y / size) * LOOKUP_ROWS)));
        for (let ci = cStart; ci <= cEnd; ci++) wordLookupGrid[rIdx * LOOKUP_COLS + ci] = item;
        x += w + spaceGap;
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
    tex.needsUpdate = true;
    return tex;
  }

  function createWordSpriteTextures() {
    return cfg.phrases.map((item) => {
      const c = document.createElement('canvas');
      c.width = 512; c.height = 128;
      const g = c.getContext('2d');
      const fam = item.lang === 'MARATHI' ? '"Noto Sans Devanagari", sans-serif' : '"Cormorant Garamond", serif';
      let px = 44;
      g.font = `700 ${px}px ${fam}`;
      while (g.measureText(item.text).width > 450 && px > 20) {
        px -= 2; g.font = `700 ${px}px ${fam}`;
      }
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.shadowColor = '#f28fb0'; g.shadowBlur = 12;
      g.fillStyle = '#fff7eb';
      g.fillText(item.text, 256, 64);
      const tex = new THREE.CanvasTexture(c);
      tex.minFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      return tex;
    });
  }

  function createPlanet() {
    planetGroup = new THREE.Group();
    scene.add(planetGroup);

    eventHorizon = new THREE.Mesh(
      new THREE.SphereGeometry(1.15, 48, 48),
      new THREE.MeshBasicMaterial({ color: 0x000000 })
    );
    planetGroup.add(eventHorizon);

    const haloTex = window.LoveSpace.createGlowTexture('rgba(255,232,208,.72)', 'rgba(184,20,46,.28)', 'rgba(82,8,22,.10)');
    photonHalo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: haloTex, transparent: true, opacity: 0.54, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    photonHalo.scale.set(4.4, 4.4, 1);
    planetGroup.add(photonHalo);

    const count = window.innerWidth < 680 ? 3200 : 4200;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    accretionData = [];
    for (let i = 0; i < count; i++) {
      const r = 1.28 + Math.pow(Math.random(), 1.65) * 4.4;
      const angle = Math.random() * Math.PI * 2;
      const yOffset = (Math.random() - 0.5) * (0.22 + (r - 1.2) * 0.14);
      positions[i * 3] = Math.cos(angle) * r;
      positions[i * 3 + 1] = yOffset;
      positions[i * 3 + 2] = Math.sin(angle) * r;

      const norm = (r - 1.28) / 4.4;
      if (norm < 0.18) { colors[i * 3] = 1; colors[i * 3 + 1] = 0.91; colors[i * 3 + 2] = 0.82; }
      else if (norm < 0.62) {
        const pink = i % 5 === 0 ? 0.20 : 0;
        colors[i * 3] = 0.72 + pink;
        colors[i * 3 + 1] = 0.08 + pink * 0.30;
        colors[i * 3 + 2] = 0.18 + pink * 0.26;
      } else { colors[i * 3] = 0.32; colors[i * 3 + 1] = 0.025; colors[i * 3 + 2] = 0.048; }

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const dist = 6.5 + Math.random() * 14;
      accretionData.push({
        r, angle, yOffset,
        bx: Math.sin(phi) * Math.cos(theta) * dist,
        by: Math.sin(phi) * Math.sin(theta) * dist,
        bz: Math.cos(phi) * dist,
        target: faceTargets.length ? faceTargets[Math.floor(Math.random() * faceTargets.length)] : { u: 0.525, v: 0.57 }
      });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    accretionPoints = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.13, map: haloTex, vertexColors: true, transparent: true, opacity: 0.92,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    accretionPoints.rotation.x = 0.65;
    accretionPoints.rotation.z = -0.22;
    planetGroup.add(accretionPoints);

    const ringTex = window.LoveSpace.createRingTexture('rgba(255,232,208,.82)', 'rgba(138,16,38,.30)');
    shockRing = new THREE.Sprite(new THREE.SpriteMaterial({
      map: ringTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    shockRing.scale.set(0.1, 0.1, 1);
    scene.add(shockRing);

    const coreTex = window.LoveSpace.createGlowTexture('rgba(255,250,230,1)', 'rgba(255,196,104,.82)', 'rgba(196,22,52,.16)');
    blastCore = new THREE.Sprite(new THREE.SpriteMaterial({
      map: coreTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    blastCore.scale.set(0.1, 0.1, 1);
    scene.add(blastCore);

    magnetHalo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: haloTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    magnetHalo.scale.set(0.1, 0.1, 1);
    scene.add(magnetHalo);

    const emberCount = 4200;
    const emberPositions = new Float32Array(emberCount * 3);
    const emberColors = new Float32Array(emberCount * 3);
    emberData = [];
    for (let i = 0; i < emberCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const dist = 7 + Math.random() * 12;
      const target = choosePortraitTarget(i, emberCount, 0.50);
      emberPositions[i * 3] = 0;
      emberPositions[i * 3 + 1] = 0;
      emberPositions[i * 3 + 2] = 0;
      const palette = i % 4;
      emberColors[i * 3] = palette === 2 ? 0.78 : 1;
      emberColors[i * 3 + 1] = palette === 0 ? 0.29 : palette === 2 ? 0.70 : 0.74;
      emberColors[i * 3 + 2] = palette === 1 ? 0.19 : palette === 2 ? 0.48 : 0.58;
      emberData.push({
        bx: Math.sin(phi) * Math.cos(theta) * dist,
        by: Math.sin(phi) * Math.sin(theta) * dist,
        bz: Math.cos(phi) * dist,
        targetU: target.u,
        targetV: target.v,
        arc: (Math.random() - 0.5) * 1.4
      });
    }
    const emberGeo = new THREE.BufferGeometry();
    emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
    emberGeo.setAttribute('color', new THREE.BufferAttribute(emberColors, 3));
    emberPoints = new THREE.Points(emberGeo, new THREE.PointsMaterial({
      size: 0.075, map: haloTex, vertexColors: true, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    scene.add(emberPoints);

    const infallCount = 260;
    const infallPositions = new Float32Array(infallCount * 3);
    const infallColors = new Float32Array(infallCount * 3);
    infallData = [];
    for (let i = 0; i < infallCount; i++) {
      infallData.push({
        radius: 2.2 + Math.random() * 4.8,
        angle: Math.random() * Math.PI * 2,
        height: (Math.random() - 0.5) * 2.2,
        phase: Math.random() * 0.34
      });
      infallColors[i * 3] = i % 3 === 0 ? 1 : 0.78;
      infallColors[i * 3 + 1] = i % 3 === 0 ? 0.58 : 0.12;
      infallColors[i * 3 + 2] = i % 3 === 1 ? 0.22 : 0.36;
    }
    const infallGeo = new THREE.BufferGeometry();
    infallGeo.setAttribute('position', new THREE.BufferAttribute(infallPositions, 3));
    infallGeo.setAttribute('color', new THREE.BufferAttribute(infallColors, 3));
    infallEmbers = new THREE.Points(infallGeo, new THREE.PointsMaterial({
      size: 0.065, map: haloTex, vertexColors: true, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    scene.add(infallEmbers);
  }

  function createCosmicWords() {
    const textures = createWordSpriteTextures();
    const count = window.innerWidth < 680 ? 170 : 240;
    wordSprites = [];
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: textures[i % textures.length], transparent: true, opacity: 0.95,
        blending: THREE.AdditiveBlending, depthWrite: false
      });
      const sp = new THREE.Sprite(mat);
      const baseScale = 0.48 + Math.random() * 0.44;
      sp.scale.set(baseScale * 2.4, baseScale * 0.68, 1);
      const startRadius = 5.5 + Math.random() * 9.5;
      const startAngle = Math.random() * Math.PI * 2;
      const startY = (Math.random() - 0.5) * 9;
      const target = choosePortraitTarget(i, count, 0.50);
      const blastZ = -2.8 + Math.random() * 5;
      const visibleHalfHeight = Math.tan(65 * Math.PI / 360) * (13 - blastZ) * 0.82;
      const visibleHalfWidth = visibleHalfHeight * (innerWidth / Math.max(innerHeight, 1));
      const distanceFromEyes = Math.hypot(target.u - 0.5, target.v - 0.62);
      sp.userData = {
        baseScale,
        startRadius,
        startAngle,
        startY,
      absorbStart: Math.random() * 0.25,
      absorbEnd: 0.48 + Math.random() * 0.37,
        orbitDir: 1,
      orbitSpeed: 0.55 + Math.random() * 0.85,
      bx: (Math.random() * 2 - 1) * Math.min(7.2, visibleHalfWidth),
      by: (Math.random() * 2 - 1) * Math.min(4.6, visibleHalfHeight),
      bz: blastZ,
      spin: (Math.random() - 0.5) * 3,
      targetU: target.u,
      targetV: target.v,
      magnetDelay: Math.min(0.18, distanceFromEyes * 0.28 + Math.random() * 0.08)
      };
      scene.add(sp);
      wordSprites.push(sp);
    }
  }

  function createPortrait(photoTex, textTex) {
    portraitUniforms = {
      uPhoto: { value: photoTex }, uText: { value: textTex }, uReveal: { value: 0 },
      uTime: { value: 0 }, uSpot: { value: new THREE.Vector2(0.5, 0.54) },
      uSpotActive: { value: 0 }, uAudioEnergy: { value: 0 },
      uClimaxGlow: { value: 0 }, uScanProgress: { value: -0.35 }
    };
    const vertexShader = `varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;
    const fragmentShader = `
      uniform sampler2D uPhoto; uniform sampler2D uText; uniform float uReveal;
      uniform float uTime; uniform vec2 uSpot; uniform float uSpotActive;
      uniform float uAudioEnergy; uniform float uClimaxGlow; uniform float uScanProgress;
      varying vec2 vUv;
      void main(){
        if(uReveal<=0.001) discard;
        float reveal=smoothstep(0.08,0.78,uReveal);
        float spotDist=length(vUv-uSpot);
        float spot=exp(-spotDist*spotDist*22.0)*uSpotActive;
        vec2 textUv=vUv+vec2(sin(uTime*2.2+vUv.y*25.0),cos(uTime*1.9+vUv.x*25.0))*0.0012*spot;
        float letter=texture2D(uText,textUv).r;
        vec4 photoSample=texture2D(uPhoto,vUv);
        float fgMask=photoSample.a;
        if(fgMask<=0.015) discard;
        vec3 photoRgb=photoSample.rgb;
        float lum=dot(photoRgb,vec3(.299,.587,.114));
        float tone=0.20+0.86*pow(clamp(lum,0.0,1.0),0.78);
        vec3 monoCol=mix(vec3(.18,.17,.16),vec3(1.16,1.13,1.08),tone);
        vec3 vividCol=photoRgb*1.28+vec3(.055,.018,.025)*lum;
        float diagCoord=(vUv.x*0.72+(1.0-vUv.y)*0.72)/1.44;
        float colorRevealed=1.0-smoothstep(uScanProgress-0.08,uScanProgress+0.04,diagCoord);
        float beamDist=abs(diagCoord-uScanProgress);
        float shine=exp(-beamDist*beamDist*260.0)
          *smoothstep(-0.35,-0.05,uScanProgress)
          *(1.0-smoothstep(1.05,1.45,uScanProgress));
        float shimmer=1.0+spot*.045*(.7+.3*sin(uTime*4.2+vUv.y*45.0))+uAudioEnergy*.018;
        vec3 color=mix(monoCol,vividCol,colorRevealed)*shimmer*letter;
        float faceGlow=exp(-length((vUv-vec2(.5,.62))*vec2(1.0,1.3))*3.5);
        float sculptGlow=uClimaxGlow*(.30+.70*faceGlow);
        color+=vec3(1.0,.84,.62)*sculptGlow*letter*(.12+tone*.46);
        color+=vec3(1.0,.92,.76)*shine*(.45+tone*.85)*letter;
        color+=vec3(.04,.012,.018)*spot*lum*letter;
        float edge=smoothstep(0.0,.12,vUv.x)*smoothstep(1.0,.88,vUv.x)*smoothstep(0.0,.12,vUv.y)*smoothstep(1.0,.88,vUv.y);
        float alpha=max(letter*(.10+tone*.88+spot*.45+sculptGlow*tone*.16),spot*.12*lum)*reveal*edge;
        color*=fgMask;
        alpha*=fgMask;
        gl_FragColor=vec4(color,alpha);
      }`;
    portraitMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(portraitPlaneSize, portraitPlaneSize),
      new THREE.ShaderMaterial({ uniforms: portraitUniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false })
    );
    scene.add(portraitMesh);
    fitPortraitPlane();
    createPortraitDust();
  }

  function createPortraitDust() {
    const count = 88;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    dustData = [];
    const width = getWorldSize();
    for (let i = 0; i < count; i++) {
      const x = (Math.random() - 0.5) * width * 0.82;
      const y = (Math.random() - 0.5) * width * 0.88;
      const z = (Math.random() - 0.5) * 0.42;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      colors[i * 3] = 1;
      colors[i * 3 + 1] = i % 3 === 0 ? 0.66 : 0.82;
      colors[i * 3 + 2] = i % 3 === 0 ? 0.50 : 0.70;
      dustData.push({ x, y, z, phase: Math.random() * Math.PI * 2, speed: 0.35 + Math.random() * 0.7 });
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    dustGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    portraitDust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
      size: 0.035, map: window.LoveSpace.createGlowTexture('rgba(255,244,218,.95)', 'rgba(242,143,176,.38)', 'rgba(236,201,123,.06)'),
      vertexColors: true, transparent: true, opacity: 0.52,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    portraitDust.visible = false;
    scene.add(portraitDust);
  }

  function fitPortraitPlane() {
    if (!camera || !portraitMesh) return;
    const visH = 2 * Math.tan(camera.fov * Math.PI / 360) * 11.2;
    const visW = visH * camera.aspect;
    const s = Math.min(visW * 0.92, visH * 0.84) / portraitPlaneSize;
    portraitMesh.scale.set(s, s, 1);
  }

  function getWorldSize() { return portraitPlaneSize * (portraitMesh ? portraitMesh.scale.x : 1); }

  function updateTooltip(uvX, uvY, show) {
    if (!show || uvX < 0.06 || uvX > 0.94 || uvY < 0.06 || uvY > 0.94) {
      tooltipEl.classList.add('hidden'); return;
    }
    const col = Math.max(0, Math.min(LOOKUP_COLS - 1, Math.floor(uvX * LOOKUP_COLS)));
    const row = Math.max(0, Math.min(LOOKUP_ROWS - 1, Math.floor(uvY * LOOKUP_ROWS)));
    const item = wordLookupGrid[row * LOOKUP_COLS + col];
    if (item) { tipLangEl.textContent = item.lang === 'MARATHI' ? 'मराठी' : '♥'; tipWordEl.textContent = item.text; }
    tooltipWorldPosition.set((uvX - 0.5) * getWorldSize(), (uvY - 0.5) * getWorldSize(), 0);
    tooltipWorldPosition.project(camera);
    const left = Math.round(Math.min(innerWidth - 200, Math.max(12, (tooltipWorldPosition.x * 0.5 + 0.5) * innerWidth)));
    const top = Math.round(Math.min(innerHeight - 108, Math.max(58, (-tooltipWorldPosition.y * 0.5 + 0.5) * innerHeight)));
    if (left !== tooltipLastX || top !== tooltipLastY) {
      tooltipEl.style.left = `${left}px`;
      tooltipEl.style.top = `${top}px`;
      tooltipLastX = left;
      tooltipLastY = top;
    }
    tooltipEl.classList.remove('hidden');
  }

  function bindEvents() {
    const update = (cx, cy) => {
      pointer.ndcX = cx / innerWidth * 2 - 1;
      pointer.ndcY = -(cy / innerHeight) * 2 + 1;
      pointer.active = currentPhase >= 4;
      if (pointer.active) pointer.lastUserMove = performance.now();
      if (pointer.isDown && currentPhase >= 4) autoZoomCancelled = true;
      if (currentPhase >= 4 && portraitMesh && camera) {
        pointerNdc.set(pointer.ndcX, pointer.ndcY);
        raycaster.setFromCamera(pointerNdc, camera);
        raycastHits.length = 0;
        raycaster.intersectObject(portraitMesh, false, raycastHits);
        if (raycastHits.length && raycastHits[0].uv) {
          pointer.uvX = raycastHits[0].uv.x;
          pointer.uvY = raycastHits[0].uv.y;
        }
      }
    };
    canvas.addEventListener('pointerdown', (e) => {
      pointer.isDown = true;
      if (currentPhase >= 4) autoZoomCancelled = true;
      update(e.clientX, e.clientY);
    });
    window.addEventListener('pointerup', () => { pointer.isDown = false; });
    window.addEventListener('pointercancel', () => { pointer.isDown = false; });
    canvas.addEventListener('mousemove', (e) => update(e.clientX, e.clientY));
    canvas.addEventListener('mouseleave', () => { pointer.active = false; });
    canvas.addEventListener('touchstart', (e) => {
      if (currentPhase >= 4) autoZoomCancelled = true;
      if (e.touches.length === 1) update(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    canvas.addEventListener('touchmove', (e) => {
      if (currentPhase >= 4) autoZoomCancelled = true;
      if (e.touches.length === 1) update(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    canvas.addEventListener('touchend', () => { pointer.active = false; pointer.isDown = false; });
    canvas.addEventListener('wheel', (e) => {
      if (currentPhase >= 4) {
        e.preventDefault();
        autoZoomCancelled = true;
        zoomTarget = Math.max(1, Math.min(4.2, zoomTarget - e.deltaY * 0.0022));
      }
    }, { passive: false });
    window.addEventListener('resize', () => {
      camera.aspect = innerWidth / innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(innerWidth, innerHeight);
      fitPortraitPlane();
    });
  }

  function animate(now) {
    requestAnimationFrame(animate);
    if (!isReady) return;
    if (!isRunning) { renderer.render(scene, camera); return; }

    const t = window.LoveAudio ? window.LoveAudio.getMasterTime() : 0;
    const dt = lastFrameTime ? Math.min(0.05, Math.max(0, (now - lastFrameTime) / 1000)) : 0.016;
    lastFrameTime = now;
    const energy = window.LoveAudio ? window.LoveAudio.getEnergy() : fallbackEnergy;
    const timeline = window.LoveAudio ? window.LoveAudio.getTimeline() : fallbackTimeline;
    const T1 = timeline.blast;
    const T2 = timeline.phase2End;
    const T3 = timeline.magnetEnd;
    const worldSize = getWorldSize();

    if (spaceRig) {
      if (t < T1) spaceRig.group.rotation.y += dt * 0.040;
      else if (t >= T2 && t < T3) spaceRig.group.rotation.y -= dt * 0.075;
      else spaceRig.group.rotation.y += dt * 0.018;
      spaceRig.nebula.rotation.z -= dt * 0.012;
    }

    if (portraitUniforms) portraitUniforms.uAudioEnergy.value = energy.overall;

    if (t < T1) {
      currentPhase = 1;
      const p = T1 > 0 ? Math.max(0, Math.min(1, t / T1)) : 0;
      const overload = smoothstep(0.84, 1, p);
      const vib = Math.pow(Math.max(0, Math.min(1, (p - 0.84) / 0.16)), 1.5);
      planetGroup.visible = true;
      eventHorizon.visible = true;
      planetGroup.position.set(
        (Math.sin(t * 74) * 0.6 + Math.cos(t * 118) * 0.4) * 0.28 * vib,
        (Math.cos(t * 86) * 0.6 + Math.sin(t * 131) * 0.4) * 0.28 * vib,
        Math.sin(t * 95) * 0.14 * vib
      );
      eventHorizon.scale.setScalar(1 - vib * 0.22 + Math.sin(t * 62) * 0.09 * vib);
      photonHalo.visible = true;
      photonHalo.scale.setScalar(4.4 * (1 + vib * 0.20));
      photonHalo.material.opacity = 0.54 + overload * 0.24 + vib * 0.15;
      photonHalo.material.color.setRGB(1 + vib * 0.24, 1 + vib * 0.10, 1);
      portraitMesh.visible = false;
      portraitUniforms.uReveal.value = 0;
      flashEl.style.opacity = 0;
      tooltipEl.classList.add('hidden');
      shockRing.visible = false;
      blastCore.visible = false;
      magnetHalo.visible = false;
      emberPoints.visible = false;
      infallEmbers.visible = overload > 0.001;
      portraitDust.visible = false;

      const pulse = p > 0.82 ? 1 + Math.sin((p - 0.82) * 28) * 0.018 * energy.overall : 1;
      accretionPoints.rotation.y += dt * (0.24 + p * 0.18 + overload * 1.65 + vib * 4.5);
      accretionPoints.scale.setScalar(pulse);
      accretionPoints.material.opacity = Math.min(1, 0.92 + overload * 0.08);
      const diskPositions = accretionPoints.geometry.attributes.position.array;
      for (let i = 0; i < accretionData.length; i++) {
        const d = accretionData[i];
        const angle = d.angle + t * d.r * 0.018;
        const inward = 1 - smoothstep(0.80, 1, p) * 0.06;
        diskPositions[i * 3] = Math.cos(angle) * d.r * inward;
        diskPositions[i * 3 + 1] = d.yOffset;
        diskPositions[i * 3 + 2] = Math.sin(angle) * d.r * inward;
      }
      accretionPoints.geometry.attributes.position.needsUpdate = true;

      const cameraRumble = overload * 0.012;
      camera.position.set(
        Math.sin(p * 9.0) * cameraRumble + Math.sin(t * 120) * 0.08 * vib,
        Math.cos(p * 11.0) * cameraRumble + Math.cos(t * 113) * 0.08 * vib,
        11.6 - overload * 2.0
      );
      camera.lookAt(0, 0, 0);

      for (let i = 0; i < wordSprites.length; i++) {
        const sp = wordSprites[i];
        const ud = sp.userData;
        const u = smoothstep(ud.absorbStart, ud.absorbEnd, p);
        const radius = ud.startRadius * Math.pow(1 - u, 2.35);
        const angle = ud.startAngle + t * ud.orbitSpeed + (u * 3.8 + u * u * 5.2) * ud.orbitDir;
        const scaleMul = 1 - smoothstep(0.65, 1, u) * 0.88;
        sp.position.set(
          Math.cos(angle) * radius,
          ud.startY * Math.pow(1 - u, 1.8),
          Math.sin(angle) * radius
        );
        const approach = 1 - smoothstep(3.5, 1.15, radius);
        sp.scale.set(
          ud.baseScale * scaleMul * 2.4 * (1 + approach * 0.35),
          ud.baseScale * scaleMul * 0.68 * (1 - approach * 0.22),
          1
        );
        sp.material.rotation = angle + Math.PI * 0.5 + ud.spin * 0.08;
        sp.material.color.setRGB(1 + approach * 0.38, 1 + approach * 0.16, 1 + approach * 0.08);
        sp.visible = u < 0.98;
        sp.material.opacity = u >= 0.98 ? 0 : 0.90 * (1 - smoothstep(0.72, 0.98, u));
      }
      const infallPositions = infallEmbers.geometry.attributes.position.array;
      const infallT = overload;
      for (let i = 0; i < infallData.length; i++) {
        const d = infallData[i];
        const u = Math.min(1, infallT * 1.15 + d.phase * infallT);
        const r = d.radius * Math.pow(1 - u, 1.8);
        const angle = d.angle + u * 5.2;
        infallPositions[i * 3] = Math.cos(angle) * r;
        infallPositions[i * 3 + 1] = d.height * (1 - u);
        infallPositions[i * 3 + 2] = Math.sin(angle) * r;
      }
      infallEmbers.geometry.attributes.position.needsUpdate = true;
      infallEmbers.material.opacity = overload * 0.72;
      eventHorizon.visible = true;
    } else if (t < T2) {
      currentPhase = 2;
      const bt = (t - T1) / Math.max(T2 - T1, 0.001);
      const outT = 1 - Math.pow(1 - bt, 2.6);
      const pop = smoothstep(0, 0.10 / Math.max(T2 - T1, 0.001), bt);
      planetGroup.visible = true;
      planetGroup.position.set(0, 0, 0);
      eventHorizon.visible = false;
      infallEmbers.visible = false;
      portraitDust.visible = false;
      portraitMesh.visible = false;
      portraitUniforms.uReveal.value = 0;
      portraitUniforms.uClimaxGlow.value = 0;
      magnetHalo.visible = false;
      magnetHalo.material.opacity = 0;

      const flashAlpha = bt < 0.02 ? bt / 0.02 : Math.max(0, 1 - (bt - 0.02) / (0.22 / Math.max(T2 - T1, 0.001)));
      flashEl.style.opacity = (Math.max(0, Math.min(0.82, flashAlpha * 0.82))).toFixed(3);
      flashEl.style.background = 'radial-gradient(circle at center,#fff8eb 0%,#ffe1a8 30%,rgba(217,138,95,.10) 58%,transparent 100%)';

      const shake = Math.max(0, 1 - bt / (0.35 / Math.max(T2 - T1, 0.001)));
      const kick = smoothstep(0, 0.03, bt);
      camera.position.set(
        Math.sin(9) * 0.012 * (1 - kick) + Math.sin(now * 0.085) * shake * 0.10,
        Math.cos(11) * 0.012 * (1 - kick) + Math.cos(now * 0.11) * shake * 0.10,
        9.6 + outT * 3.4
      );
      camera.fov = 50 + outT * 15;
      camera.updateProjectionMatrix();
      camera.lookAt(0, 0, 0);

      const diskPositions = accretionPoints.geometry.attributes.position.array;
      for (let i = 0; i < accretionData.length; i++) {
        const d = accretionData[i];
        diskPositions[i * 3] = d.bx * outT;
        diskPositions[i * 3 + 1] = d.by * outT;
        diskPositions[i * 3 + 2] = d.bz * outT;
      }
      accretionPoints.geometry.attributes.position.needsUpdate = true;

      for (let i = 0; i < wordSprites.length; i++) {
        const sp = wordSprites[i];
        const ud = sp.userData;
        sp.visible = true;
        sp.position.set(ud.bx * outT, ud.by * outT, ud.bz * outT);
        sp.material.rotation = ud.spin * outT * 1.4;
        sp.scale.set(ud.baseScale * (0.15 + pop * 0.85) * 2.4, ud.baseScale * (0.15 + pop * 0.85) * 0.68, 1);
        sp.material.color.setRGB(1, 1, 1);
        sp.material.opacity = pop;
      }

      const emberPositions = emberPoints.geometry.attributes.position.array;
      for (let i = 0; i < emberData.length; i++) {
        const d = emberData[i];
        emberPositions[i * 3] = d.bx * outT;
        emberPositions[i * 3 + 1] = d.by * outT;
        emberPositions[i * 3 + 2] = d.bz * outT;
      }
      emberPoints.geometry.attributes.position.needsUpdate = true;
      emberPoints.visible = true;
      emberPoints.material.opacity = pop;

      shockRing.visible = bt < 0.92;
      shockRing.scale.setScalar(0.8 + outT * 24);
      shockRing.material.opacity = bt < 0.92 ? 0.92 * (1 - smoothstep(0, 0.92, bt)) : 0;
      blastCore.visible = bt < 0.40;
      blastCore.scale.setScalar(0.1 + smoothstep(0, 0.12, bt) * 9.5);
      blastCore.material.opacity = bt < 0.40 ? 0.95 * (1 - smoothstep(0.04, 0.40, bt)) : 0;
      photonHalo.visible = bt < 0.24;
      photonHalo.scale.setScalar(4.4 + outT * 5);
      photonHalo.material.opacity = Math.max(0, (1 - bt / 0.24) * 0.78);
    } else if (t < T3) {
      currentPhase = 3;
      const mt = (t - T2) / Math.max(T3 - T2, 0.001);
      flashEl.style.opacity = 0;
      const cameraEase = mt * mt * (3 - 2 * mt);
      camera.fov = 50 + 15 * (1 - smoothstep(0, 0.34, mt));
      camera.updateProjectionMatrix();
      camera.position.x *= 0.90;
      camera.position.y *= 0.90;
      camera.position.z = 13 - 0.8 * cameraEase;
      camera.lookAt(0, 0, 0);
      planetGroup.visible = true;
      accretionPoints.material.opacity = 0.38 * (1 - smoothstep(0, 0.78, mt));
      eventHorizon.visible = false;
      photonHalo.visible = false;
      shockRing.visible = false;
      shockRing.material.opacity = 0;
      blastCore.visible = false;
      blastCore.material.opacity = 0;
      emberPoints.visible = false;
      infallEmbers.visible = false;
      portraitDust.visible = false;
      magnetHalo.visible = mt < 0.72;
      magnetHalo.material.opacity = mt < 0.72 ? Math.min(0.30, (1 - mt) * 0.30) : 0;
      magnetHalo.scale.setScalar(0.8 + mt * 1.2);

      if (portraitMesh) portraitMesh.visible = mt > 0.08;
      portraitUniforms.uReveal.value = smoothstep(0.42, 0.96, mt);
      portraitUniforms.uSpotActive.value = 0;
      portraitUniforms.uTime.value = t;
      portraitUniforms.uClimaxGlow.value = smoothstep(0.42, 1, mt);

      const diskPositions = accretionPoints.geometry.attributes.position.array;
      for (let i = 0; i < accretionData.length; i++) {
        const d = accretionData[i];
        const ease = cameraEase;
        const tx = (d.target.u - 0.5) * worldSize;
        const ty = (d.target.v - 0.5) * worldSize;
        const vortex = mt * (1 - mt) * 1.8;
        const bx = d.bx * Math.cos(vortex) - d.by * Math.sin(vortex);
        const by = d.bx * Math.sin(vortex) + d.by * Math.cos(vortex);
        diskPositions[i * 3] = bx * (1 - ease) + tx * ease;
        diskPositions[i * 3 + 1] = by * (1 - ease) + ty * ease;
        diskPositions[i * 3 + 2] = d.bz * (1 - ease);
      }
      accretionPoints.geometry.attributes.position.needsUpdate = true;

      for (let i = 0; i < wordSprites.length; i++) {
        const sp = wordSprites[i];
        const ud = sp.userData;
        const localT = Math.max(0, Math.min(1, (mt - ud.magnetDelay) / Math.max(0.86 - ud.magnetDelay, 0.001)));
        const ease = localT < 0.35
          ? 0.22 * Math.pow(localT / 0.35, 1.8)
          : 0.22 + 0.78 * (1 - Math.pow(1 - (localT - 0.35) / 0.65, 3.0));
        const spiral = Math.sin(localT * Math.PI) * (1 - localT) * 0.85;
        const tx = (ud.targetU - 0.5) * worldSize;
        const ty = (ud.targetV - 0.5) * worldSize;
        const bx = ud.bx * Math.cos(spiral) - ud.bz * Math.sin(spiral);
        const bz = ud.bx * Math.sin(spiral) + ud.bz * Math.cos(spiral);
        sp.visible = true;
        sp.position.set(bx * (1 - ease) + tx * ease, ud.by * (1 - ease) + ty * ease, bz * (1 - ease));
        sp.material.rotation = ud.spin * 1.4 * (1 - localT) + spiral;
        const shrink = 1 - ease * 0.68;
        sp.scale.set(ud.baseScale * 2.4 * shrink, ud.baseScale * 0.68 * shrink, 1);
        sp.material.color.setRGB(1, 1, 1);
        sp.material.opacity = Math.max(0, 1 - smoothstep(0.84, 1, localT));
      }

      const emberPositions = emberPoints.geometry.attributes.position.array;
      for (let i = 0; i < emberData.length; i++) {
        const d = emberData[i];
        const ease = cameraEase;
        const arc = mt * (1 - mt) * d.arc;
        const bx = d.bx * Math.cos(arc) - d.bz * Math.sin(arc);
        const bz = d.bx * Math.sin(arc) + d.bz * Math.cos(arc);
        const tx = (d.targetU - 0.5) * worldSize;
        const ty = (d.targetV - 0.5) * worldSize;
        emberPositions[i * 3] = bx * (1 - ease) + tx * ease;
        emberPositions[i * 3 + 1] = d.by * (1 - ease) + ty * ease;
        emberPositions[i * 3 + 2] = bz * (1 - ease);
      }
      emberPoints.geometry.attributes.position.needsUpdate = true;
      emberPoints.visible = true;
      emberPoints.material.opacity = Math.max(0, 1 - smoothstep(0.62, 0.98, mt));
    } else {
      currentPhase = 4;
      planetGroup.visible = false;
      magnetHalo.visible = false;
      magnetHalo.material.opacity = 0;
      shockRing.visible = false;
      blastCore.visible = false;
      emberPoints.visible = false;
      infallEmbers.visible = false;
      for (let i = 0; i < wordSprites.length; i++) wordSprites[i].visible = false;
      portraitMesh.visible = true;
      portraitUniforms.uReveal.value = 1;
      portraitUniforms.uTime.value = t;
      const p4t = Math.max(0, t - T3);
      const scanProgress = p4t < 0.35
        ? -0.35
        : Math.min(1.45, -0.35 + ((p4t - 0.35) / 2.6) * 1.8);
      portraitUniforms.uScanProgress.value = scanProgress;
      portraitUniforms.uClimaxGlow.value = 1 - smoothstep(0, 0.65, p4t);
      const tourStart = 3.55;
      const tourDuration = Math.max(0, Math.min(11.5, timeline.duration - T3 - 3.5 - tourStart));
      const tourEnd = tourStart + tourDuration;
      const finalOutDuration = Math.min(2.4, tourDuration * 0.30);
      const panEnd = tourEnd - finalOutDuration;
      const autoTourActive = !autoZoomCancelled && tourDuration > 0
        && p4t >= tourStart && p4t < tourEnd;
      portraitDust.visible = true;
      portraitDust.material.opacity = 0.34 + energy.overall * 0.16;
      const dustPositions = portraitDust.geometry.attributes.position.array;
      for (let i = 0; i < dustData.length; i++) {
        const d = dustData[i];
        dustPositions[i * 3] = d.x + Math.sin(t * d.speed + d.phase) * 0.045;
        dustPositions[i * 3 + 1] = d.y + Math.cos(t * d.speed * 0.72 + d.phase) * 0.055;
        dustPositions[i * 3 + 2] = d.z + Math.sin(t * 0.5 + d.phase) * 0.025;
      }
      portraitDust.geometry.attributes.position.needsUpdate = true;

      let focusX = portraitUniforms.uSpot.value.x;
      let focusY = portraitUniforms.uSpot.value.y;
      const timeSince = (now - pointer.lastUserMove) / 1000;
      if (!autoZoomCancelled) {
        focusX = 0.5;
        focusY = 0.5;
        if (p4t >= tourStart && p4t < panEnd && tourDuration > 0) {
          const progress = (p4t - tourStart) / Math.max(panEnd - tourStart, 0.001);
          const eased = easeInOutCubic(progress);
          zoomCurrent = 1 + 2 * eased;
          sampleTourFocus(progress, tourFocus);
          focusX = tourFocus.x;
          focusY = tourFocus.y;
        } else if (p4t >= panEnd && p4t < tourEnd && tourDuration > 0) {
          const progress = (p4t - panEnd) / Math.max(finalOutDuration, 0.001);
          zoomCurrent = 3 - 2 * easeInOutCubic(progress);
        } else {
          zoomCurrent = 1;
        }
        zoomTarget = zoomCurrent;
      } else {
        zoomCurrent += (zoomTarget - zoomCurrent) * 0.08;
        if (pointer.active || timeSince < 4) {
          focusX = pointer.uvX;
          focusY = pointer.uvY;
        }
      }
      const spotX = pointer.active ? pointer.uvX : focusX;
      const spotY = pointer.active ? pointer.uvY : focusY;
      const spot = pointer.active ? 1 : (timeSince < 4 ? 0.45 : (autoTourActive ? 0.12 : 0));
      portraitUniforms.uSpot.value.x += (spotX - portraitUniforms.uSpot.value.x) * 0.09;
      portraitUniforms.uSpot.value.y += (spotY - portraitUniforms.uSpot.value.y) * 0.09;
      portraitUniforms.uSpotActive.value += (spot - portraitUniforms.uSpotActive.value) * 0.07;
      const pan = Math.max(0, zoomCurrent - 1) / zoomCurrent;
      const panX = (focusX - 0.5) * worldSize * pan * 0.85;
      const panY = (focusY - 0.5) * worldSize * pan * 0.85;
      const targetZ = 11.2 / zoomCurrent;
      const cameraEase = 1 - Math.exp(-dt * 8);
      camera.position.x += (panX - camera.position.x) * cameraEase;
      camera.position.y += (panY - camera.position.y) * cameraEase;
      camera.position.z += (targetZ - camera.position.z) * cameraEase;
      if (!autoZoomCancelled && p4t >= tourEnd) camera.position.set(0, 0, 11.2);
      camera.lookAt(camera.position.x * 0.85, camera.position.y * 0.85, 0);
      portraitMesh.rotation.x += (pointer.ndcY * 0.06 - portraitMesh.rotation.x) * 0.06;
      portraitMesh.rotation.y += (pointer.ndcX * 0.06 - portraitMesh.rotation.y) * 0.06;
      if (autoTourActive && !autoZoomCancelled) {
        updateTooltip(focusX, focusY, true);
      } else {
        updateTooltip(portraitUniforms.uSpot.value.x, portraitUniforms.uSpot.value.y, portraitUniforms.uSpotActive.value > 0.35);
      }
    }

    if (onHudUpdate && (now - lastHudUpdate >= 100 || currentPhase !== lastHudPhase)) {
      onHudUpdate(currentPhase, t, zoomCurrent);
      lastHudUpdate = now;
      lastHudPhase = currentPhase;
    }
    renderer.render(scene, camera);
  }

  function startShow() {
    if (!isReady) return;
    zoomTarget = 1;
    zoomCurrent = 1;
    autoZoomCancelled = false;
    currentPhase = 0;
    pointer.active = false;
    pointer.isDown = false;
    if (planetGroup) planetGroup.position.set(0, 0, 0);
    camera.fov = 50;
    camera.position.set(0, 0, 11.2);
    camera.updateProjectionMatrix();
    if (portraitUniforms) {
      portraitUniforms.uReveal.value = 0;
      portraitUniforms.uSpot.value.set(0.5, 0.54);
      portraitUniforms.uSpotActive.value = 0;
      portraitUniforms.uClimaxGlow.value = 0;
      portraitUniforms.uScanProgress.value = -0.35;
    }
    if (portraitMesh) portraitMesh.rotation.set(0, 0, 0);
    isRunning = true;
    lastFrameTime = 0;
    lastHudUpdate = 0;
  }

  function toggleZoom() {
    if (currentPhase >= 4) autoZoomCancelled = true;
    zoomTarget = zoomCurrent > 1.8 ? 1 : 3.0;
    return zoomTarget > 1.8;
  }

  function init(hudCallback, onReady, onError) {
    onHudUpdate = hudCallback;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(innerWidth, innerHeight);
    renderer.setClearColor(0x020204, 1);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 120);
    camera.position.set(0, 0, 11.2);
    spaceRig = window.LoveSpace.createStarfield(scene);
    bindEvents();

    const img = new Image();
    img.onload = async () => {
      try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (_) {}
      const photoTex = buildPhotoTexture(img);
      const textTex = buildTypographyWallTexture();
      createPlanet();
      createCosmicWords();
      createPortrait(photoTex, textTex);
      isReady = true;
      requestAnimationFrame(animate);
      if (onReady) onReady();
    };
    img.onerror = () => { if (onError) onError(); };
    img.src = cfg.photoSrc;
  }

  return { init, startShow, toggleZoom };
})();
