/*
 * room3d.js — Sala de aula 3D v2
 *
 * Melhorias desta versão:
 * - arquitetura, mobiliário e avatares modelados com muito mais detalhe;
 * - texturas procedurais (piso, paredes, tapete, cartazes e janela);
 * - luz do sol com sombras suaves, luzes do teto e partículas de poeira;
 * - avatares com braços/pernas animados, mochila, rosto e cabelo;
 * - câmera suave com zoom, pinça, três pontos de vista e tela cheia;
 * - movimento com aceleração, joystick analógico e colisão com móveis;
 * - qualidade gráfica ajustável e resolução dinâmica para celular.
 *
 * A API pública continua a mesma usada por peer-room.js.
 */
(function () {
  'use strict';

  const ROOM = {
    width: 16,
    depth: 11.6,
    height: 4.7,
    left: -8,
    right: 8,
    front: -5.8,
    back: 5.8
  };

  const QUALITY_LEVELS = [
    { id: 'alta', label: 'Qualidade: alta', pixelRatio: 1.75, shadow: 2048, particles: true },
    { id: 'equilibrada', label: 'Qualidade: equilibrada', pixelRatio: 1.35, shadow: 1024, particles: true },
    { id: 'leve', label: 'Qualidade: leve', pixelRatio: 1, shadow: 0, particles: false }
  ];

  let stage, wrap, overlay, video;
  let renderer, scene, camera, world;
  let architecture, exterior, floorGroup, furniture, effects, avatarsGroup, previewGroup;
  let frontWallGroup, backWallGroup, leftWallGroup, rightWallGroup, ceilingGroup, exteriorGround;
  let boardTexture = null;
  let sunLight, ceilingLights = [], dust, clockHands = null, projectorLens = null;
  let localAvatar = null;
  let remotes = {};
  let previewAvatars = [];
  let pendingPreviewAvatar = null;
  let localAvatarConfig = null;
  let keys = {};
  let joystick = { x: 0, y: 0, active: false };
  let velocity = { x: 0, z: 0 };
  let localSpeed = 0;
  let yaw = 0;
  let pitch = 0.42;
  let camDist = 6.4;
  let cameraMode = 'follow';
  let cameraTarget = null;
  let cameraPosition = null;
  let started = false;
  let cameraStream = null;
  let xrSession = null;
  let clock = null;
  let qualityIndex = 1;
  let dynamicPixelRatio = 1.35;
  let frameTimeAverage = 16;
  let lastQualityCheck = 0;
  let obstacles = [];

  const geometryCache = new Map();
  const roundedGeometryCache = new Map();
  const materialCache = new Map();

  function el(id) { return document.getElementById(id); }
  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function damp(current, target, lambda, dt) {
    return lerp(current, target, 1 - Math.exp(-lambda * dt));
  }
  function angleLerp(current, target, lambda, dt) {
    let diff = target - current;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return current + diff * (1 - Math.exp(-lambda * dt));
  }
  function hashCode(text) {
    let hash = 2166136261;
    const value = String(text || 'Aluno');
    for (let i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return Math.abs(hash);
  }
  function seededRandom(seed) {
    let state = seed >>> 0;
    return function () {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  function canvasTexture(width, height, draw, repeatX, repeatY) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    draw(canvas.getContext('2d'), width, height);
    const texture = new THREE.CanvasTexture(canvas);
    if ('colorSpace' in texture) texture.colorSpace = THREE.SRGBColorSpace; else texture.encoding = THREE.sRGBEncoding;
    texture.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;
    if (repeatX || repeatY) {
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(repeatX || 1, repeatY || 1);
    }
    return texture;
  }

  function makeFloorTexture() {
    return canvasTexture(1024, 1024, function (ctx, w, h) {
      const random = seededRandom(42);
      ctx.fillStyle = '#9a6a43';
      ctx.fillRect(0, 0, w, h);
      const plankH = h / 8;
      for (let row = 0; row < 8; row++) {
        const offset = row % 2 ? -w / 4 : 0;
        for (let col = -1; col < 3; col++) {
          const x = offset + col * w / 2;
          const tone = 0.9 + random() * 0.22;
          ctx.fillStyle = 'rgb(' + Math.round(166 * tone) + ',' + Math.round(112 * tone) + ',' + Math.round(70 * tone) + ')';
          ctx.fillRect(x + 3, row * plankH + 3, w / 2 - 6, plankH - 6);
          ctx.strokeStyle = 'rgba(82,48,25,.55)';
          ctx.lineWidth = 4;
          ctx.strokeRect(x + 2, row * plankH + 2, w / 2 - 4, plankH - 4);
          for (let grain = 0; grain < 13; grain++) {
            const gy = row * plankH + 12 + random() * (plankH - 24);
            ctx.strokeStyle = 'rgba(105,61,31,' + (0.08 + random() * 0.13) + ')';
            ctx.lineWidth = 1 + random() * 2;
            ctx.beginPath();
            ctx.moveTo(x + 12, gy);
            ctx.bezierCurveTo(x + w * 0.16, gy + random() * 8 - 4, x + w * 0.34, gy + random() * 8 - 4, x + w / 2 - 12, gy);
            ctx.stroke();
          }
        }
      }
    }, 3, 2.2);
  }

  function makeWallTexture(base, accent) {
    return canvasTexture(512, 512, function (ctx, w, h) {
      const random = seededRandom(base);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 5200; i++) {
        ctx.fillStyle = 'rgba(255,255,255,' + (random() * 0.035) + ')';
        ctx.fillRect(random() * w, random() * h, 2, 2);
      }
      ctx.strokeStyle = 'rgba(70,90,86,.10)';
      ctx.lineWidth = 2;
      for (let x = 0; x <= w; x += 128) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
    }, 4, 1.4);
  }

  function makeCeilingTexture() {
    return canvasTexture(512, 512, function (ctx, w, h) {
      ctx.fillStyle = '#f7f5ef';
      ctx.fillRect(0, 0, w, h);
      const random = seededRandom(99);
      for (let i = 0; i < 2600; i++) {
        ctx.fillStyle = 'rgba(120,125,120,' + (0.03 + random() * 0.05) + ')';
        ctx.fillRect(random() * w, random() * h, 2, 2);
      }
      ctx.strokeStyle = '#cfd4cf';
      ctx.lineWidth = 5;
      ctx.strokeRect(0, 0, w, h);
      ctx.beginPath();
      ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h);
      ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2);
      ctx.stroke();
    }, 6, 4);
  }

  function makeRugTexture() {
    return canvasTexture(512, 768, function (ctx, w, h) {
      ctx.fillStyle = '#134e4a';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#2dd4bf';
      ctx.lineWidth = 14;
      ctx.strokeRect(28, 28, w - 56, h - 56);
      ctx.strokeStyle = 'rgba(255,255,255,.28)';
      ctx.lineWidth = 3;
      ctx.strokeRect(58, 58, w - 116, h - 116);
      ctx.save();
      ctx.translate(w / 2, h / 2);
      for (let i = 0; i < 8; i++) {
        ctx.rotate(Math.PI / 4);
        ctx.strokeStyle = i % 2 ? 'rgba(45,212,191,.35)' : 'rgba(167,139,250,.35)';
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.moveTo(0, -250);
        ctx.lineTo(72, -105);
        ctx.lineTo(-72, -105);
        ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();
      const random = seededRandom(7);
      for (let i = 0; i < 9000; i++) {
        ctx.fillStyle = 'rgba(255,255,255,' + (random() * 0.045) + ')';
        ctx.fillRect(random() * w, random() * h, 2, 2);
      }
    });
  }

  function makeWindowViewTexture() {
    return canvasTexture(1024, 640, function (ctx, w, h) {
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#7dd3fc');
      sky.addColorStop(0.55, '#bae6fd');
      sky.addColorStop(1, '#fef3c7');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      const sun = ctx.createRadialGradient(790, 120, 10, 790, 120, 190);
      sun.addColorStop(0, 'rgba(255,255,220,.95)');
      sun.addColorStop(0.25, 'rgba(253,224,71,.55)');
      sun.addColorStop(1, 'rgba(253,224,71,0)');
      ctx.fillStyle = sun;
      ctx.fillRect(520, 0, 504, 390);
      ctx.fillStyle = '#fff7cc';
      ctx.beginPath(); ctx.arc(790, 120, 48, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.88)';
      [[180, 115, 72], [255, 105, 58], [610, 175, 52], [675, 165, 66]].forEach(function (cloud) {
        ctx.beginPath();
        ctx.arc(cloud[0], cloud[1], cloud[2] * 0.55, 0, Math.PI * 2);
        ctx.arc(cloud[0] + cloud[2] * 0.55, cloud[1] + 8, cloud[2] * 0.42, 0, Math.PI * 2);
        ctx.arc(cloud[0] - cloud[2] * 0.55, cloud[1] + 10, cloud[2] * 0.4, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.fillStyle = '#93c5fd';
      ctx.globalAlpha = 0.55;
      [[40, 300, 130, 210], [205, 255, 105, 255], [700, 285, 150, 225], [885, 240, 110, 270]].forEach(function (b) {
        ctx.fillRect(b[0], b[1], b[2], b[3]);
      });
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(255,255,255,.65)';
      for (let x = 65; x < 980; x += 42) {
        for (let y = 285; y < 480; y += 38) {
          if ((x + y) % 3) ctx.fillRect(x, y, 18, 20);
        }
      }
      ctx.fillStyle = '#65a30d';
      ctx.beginPath();
      ctx.moveTo(0, 510);
      ctx.bezierCurveTo(220, 440, 380, 545, 590, 500);
      ctx.bezierCurveTo(790, 458, 900, 530, 1024, 495);
      ctx.lineTo(1024, 640); ctx.lineTo(0, 640); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#3f6212';
      for (let i = 0; i < 18; i++) {
        const x = 35 + i * 58;
        const y = 520 + Math.sin(i * 1.7) * 24;
        ctx.fillRect(x - 5, y, 10, 62);
        ctx.beginPath(); ctx.arc(x, y - 22, 34 + (i % 3) * 8, 0, Math.PI * 2); ctx.fill();
      }
    });
  }

  function makePosterTexture(kind) {
    return canvasTexture(512, 640, function (ctx, w, h) {
      const palettes = {
        ads: ['#0f766e', '#ccfbf1', '</>'],
        dados: ['#1d4ed8', '#dbeafe', 'SQL'],
        rede: ['#7c3aed', '#ede9fe', 'WEB'],
        algoritmo: ['#b45309', '#fef3c7', 'IF →']
      };
      const palette = palettes[kind] || palettes.ads;
      ctx.fillStyle = palette[1];
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = palette[0];
      ctx.fillRect(0, 0, w, 150);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 76px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(palette[2], w / 2, 105);
      ctx.fillStyle = '#172554';
      ctx.font = '800 42px system-ui, sans-serif';
      const titles = {
        ads: ['ANÁLISE E', 'DESENVOLVIMENTO', 'DE SISTEMAS'],
        dados: ['BANCO', 'DE DADOS', ''],
        rede: ['REDES E', 'INTERNET', ''],
        algoritmo: ['ALGORITMOS', 'E LÓGICA', '']
      };
      (titles[kind] || titles.ads).forEach(function (line, i) {
        if (line) ctx.fillText(line, w / 2, 245 + i * 58);
      });
      ctx.strokeStyle = palette[0];
      ctx.lineWidth = 8;
      if (kind === 'dados') {
        [400, 455, 510].forEach(function (y) {
          ctx.beginPath(); ctx.ellipse(w / 2, y, 130, 38, 0, 0, Math.PI * 2); ctx.stroke();
        });
        ctx.beginPath(); ctx.moveTo(w / 2 - 130, 400); ctx.lineTo(w / 2 - 130, 510);
        ctx.moveTo(w / 2 + 130, 400); ctx.lineTo(w / 2 + 130, 510); ctx.stroke();
      } else if (kind === 'rede') {
        const points = [[256, 390], [130, 490], [380, 490], [256, 565]];
        ctx.beginPath();
        points.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
        ctx.closePath(); ctx.stroke();
        points.forEach(function (p) {
          ctx.fillStyle = palette[0];
          ctx.beginPath(); ctx.arc(p[0], p[1], 24, 0, Math.PI * 2); ctx.fill();
        });
      } else {
        ctx.font = '700 34px ui-monospace, monospace';
        ctx.fillStyle = '#334155';
        ctx.fillText(kind === 'ads' ? 'while (aprender) {' : 'se (praticar) {', w / 2, 430);
        ctx.fillText('  evoluir();', w / 2, 485);
        ctx.fillText('}', w / 2, 540);
      }
      ctx.strokeStyle = 'rgba(15,23,42,.18)';
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, w - 10, h - 10);
    });
  }

  function makeScreenTexture(seed) {
    return canvasTexture(512, 320, function (ctx, w, h) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, 0, w, 42);
      ['#f87171', '#facc15', '#4ade80'].forEach(function (color, i) {
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(28 + i * 30, 21, 9, 0, Math.PI * 2); ctx.fill();
      });
      const colors = ['#67e8f9', '#a78bfa', '#fbbf24', '#86efac', '#fda4af'];
      const random = seededRandom(seed);
      for (let row = 0; row < 11; row++) {
        let x = 34 + (row % 3) * 28;
        const y = 72 + row * 21;
        ctx.fillStyle = 'rgba(148,163,184,.65)';
        ctx.font = '15px ui-monospace, monospace';
        ctx.fillText(String(row + 1), 8, y + 4);
        for (let part = 0; part < 4; part++) {
          const length = 38 + random() * 92;
          ctx.fillStyle = colors[(row + part) % colors.length];
          ctx.globalAlpha = 0.82;
          ctx.fillRect(x, y - 7, length, 10);
          x += length + 16;
          if (x > w - 70) break;
        }
      }
      ctx.globalAlpha = 1;
    });
  }

  function makeAgendaTexture() {
    return canvasTexture(512, 640, function (ctx, w, h) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#0f766e';
      ctx.font = '900 48px system-ui, sans-serif';
      ctx.fillText('HOJE', 42, 78);
      ctx.strokeStyle = '#99f6e4';
      ctx.lineWidth = 8;
      ctx.beginPath(); ctx.moveTo(42, 105); ctx.lineTo(470, 105); ctx.stroke();
      const items = ['Revisar o trabalho', 'Praticar SQL', 'Estudar em grupo', 'Entregar no prazo'];
      ctx.font = '700 34px system-ui, sans-serif';
      items.forEach(function (item, i) {
        const y = 185 + i * 92;
        ctx.strokeStyle = '#0f766e';
        ctx.lineWidth = 5;
        ctx.strokeRect(45, y - 34, 38, 38);
        if (i < 2) {
          ctx.beginPath(); ctx.moveTo(52, y - 15); ctx.lineTo(64, y - 3); ctx.lineTo(80, y - 29); ctx.stroke();
        }
        ctx.fillStyle = '#1f2937';
        ctx.fillText(item, 105, y);
      });
    });
  }

  function makeSoftCircleTexture() {
    return canvasTexture(128, 128, function (ctx) {
      const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
      gradient.addColorStop(0, 'rgba(255,255,255,1)');
      gradient.addColorStop(0.45, 'rgba(255,255,255,.45)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 128, 128);
    });
  }

  function material(color, roughness, metalness, extra) {
    const options = extra || {};
    const key = [color, roughness, metalness, options.opacity || 1, options.emissive || 0,
      options.map ? options.map.uuid : '', options.side || ''].join('|');
    if (materialCache.has(key)) return materialCache.get(key);
    const mat = new THREE.MeshStandardMaterial({
      color: color,
      roughness: roughness == null ? 0.78 : roughness,
      metalness: metalness == null ? 0.02 : metalness,
      map: options.map || null,
      transparent: !!options.transparent,
      opacity: options.opacity == null ? 1 : options.opacity,
      emissive: options.emissive || 0x000000,
      emissiveIntensity: options.emissiveIntensity || 0,
      side: options.side || THREE.FrontSide
    });
    materialCache.set(key, mat);
    return mat;
  }

  function geometry(kind, a, b, c, d, e, f, g) {
    const key = [kind, a, b, c, d, e, f, g].join('|');
    if (geometryCache.has(key)) return geometryCache.get(key);
    let geo;
    if (kind === 'box') geo = new THREE.BoxGeometry(a, b, c);
    else if (kind === 'cylinder') geo = new THREE.CylinderGeometry(a, b, c, d || 20);
    else if (kind === 'sphere') geo = new THREE.SphereGeometry(a, b || 24, c || 18, d, e, f, g);
    else if (kind === 'torus') geo = new THREE.TorusGeometry(a, b, c || 10, d || 28, e);
    else if (kind === 'plane') geo = new THREE.PlaneGeometry(a, b);
    else geo = new THREE.BoxGeometry(1, 1, 1);
    geometryCache.set(key, geo);
    return geo;
  }

  function addMesh(parent, geo, mat, x, y, z, options) {
    const opts = options || {};
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x || 0, y || 0, z || 0);
    if (opts.rotation) mesh.rotation.set(opts.rotation[0] || 0, opts.rotation[1] || 0, opts.rotation[2] || 0);
    if (opts.scale) mesh.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
    mesh.castShadow = opts.cast !== false;
    mesh.receiveShadow = opts.receive !== false;
    if (opts.name) mesh.name = opts.name;
    parent.add(mesh);
    return mesh;
  }

  function box(parent, w, h, d, mat, x, y, z, options) {
    return addMesh(parent, geometry('box', w, h, d), mat, x, y, z, options);
  }

  function cylinder(parent, radiusTop, radiusBottom, height, mat, x, y, z, options) {
    const opts = options || {};
    return addMesh(parent, geometry('cylinder', radiusTop, radiusBottom, height, opts.segments || 20),
      mat, x, y, z, opts);
  }

  function sphere(parent, radius, mat, x, y, z, options) {
    const opts = options || {};
    return addMesh(parent, geometry('sphere', radius, opts.widthSeg || 24, opts.heightSeg || 18),
      mat, x, y, z, opts);
  }

  function roundedSlab(parent, w, d, h, radius, mat, x, y, z, options) {
    const cacheKey = ['slab', w, d, h, radius].join('|');
    if (roundedGeometryCache.has(cacheKey)) {
      return addMesh(parent, roundedGeometryCache.get(cacheKey), mat, x, y, z, options);
    }
    const r = Math.min(radius, w / 2, d / 2);
    const shape = new THREE.Shape();
    const hw = w / 2, hd = d / 2;
    shape.moveTo(-hw + r, -hd);
    shape.lineTo(hw - r, -hd);
    shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
    shape.lineTo(hw, hd - r);
    shape.quadraticCurveTo(hw, hd, hw - r, hd);
    shape.lineTo(-hw + r, hd);
    shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
    shape.lineTo(-hw, -hd + r);
    shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: h,
      bevelEnabled: true,
      bevelThickness: Math.min(0.018, h * 0.18),
      bevelSize: Math.min(0.018, r * 0.25),
      bevelSegments: 2,
      curveSegments: 6
    });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, -h / 2, 0);
    roundedGeometryCache.set(cacheKey, geo);
    return addMesh(parent, geo, mat, x, y, z, options);
  }

  function roundedPanel(parent, w, h, depth, radius, mat, x, y, z, options) {
    const cacheKey = ['panel', w, h, depth, radius].join('|');
    if (roundedGeometryCache.has(cacheKey)) {
      return addMesh(parent, roundedGeometryCache.get(cacheKey), mat, x, y, z, options);
    }
    const r = Math.min(radius, w / 2, h / 2);
    const shape = new THREE.Shape();
    const hw = w / 2, hh = h / 2;
    shape.moveTo(-hw + r, -hh);
    shape.lineTo(hw - r, -hh);
    shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
    shape.lineTo(hw, hh - r);
    shape.quadraticCurveTo(hw, hh, hw - r, hh);
    shape.lineTo(-hw + r, hh);
    shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
    shape.lineTo(-hw, -hh + r);
    shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: depth,
      bevelEnabled: true,
      bevelThickness: Math.min(0.015, depth * 0.2),
      bevelSize: Math.min(0.015, r * 0.2),
      bevelSegments: 2,
      curveSegments: 6
    });
    geo.translate(0, 0, -depth / 2);
    roundedGeometryCache.set(cacheKey, geo);
    return addMesh(parent, geo, mat, x, y, z, options);
  }

  function addObstacle(x, z, w, d) {
    obstacles.push({ x: x, z: z, halfW: w / 2, halfD: d / 2 });
  }

  function makeNameSprite(name, color) {
    const label = String(name || 'Aluno').slice(0, 18);
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.font = '800 48px system-ui, sans-serif';
    const textWidth = Math.min(390, ctx.measureText(label).width);
    const pillWidth = textWidth + 92;
    const x = (512 - pillWidth) / 2;
    ctx.shadowColor = 'rgba(0,0,0,.35)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = 'rgba(8,25,23,.86)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, 24, pillWidth, 80, 40);
    else ctx.rect(x, 24, pillWidth, 80);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(255,255,255,.42)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x + 42, 64, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + pillWidth / 2 + 22, 66, 390);
    const texture = new THREE.CanvasTexture(canvas);
    if ('colorSpace' in texture) texture.colorSpace = THREE.SRGBColorSpace; else texture.encoding = THREE.sRGBEncoding;
    texture.anisotropy = 4;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false
    }));
    sprite.scale.set(1.34, 0.335, 1);
    sprite.position.y = 2.18;
    sprite.renderOrder = 20;
    return sprite;
  }

  /*
   * Junta as peças rígidas de cada parte do corpo por material.
   * O personagem continua detalhado, mas a GPU desenha muito menos
   * objetos — importante quando há vários alunos na sala.
   */
  function mergeAvatarMeshes(group, roots) {
    if (!THREE.BufferGeometry || !THREE.Matrix4) return;
    group.updateMatrixWorld(true);
    const rootSet = new Set(roots);
    const buckets = new Map();
    const originals = [];

    group.traverse(function (child) {
      if (!child.isMesh || !child.geometry || !child.material || child.material.transparent) return;
      let current = child;
      let root = null;
      let skip = false;
      while (current && current !== group) {
        if (current.userData && current.userData.noMerge) skip = true;
        if (rootSet.has(current)) { root = current; break; }
        current = current.parent;
      }
      if (skip || !root) return;
      const key = [
        roots.indexOf(root),
        child.material.uuid,
        child.castShadow,
        child.receiveShadow
      ].join('|');
      if (!buckets.has(key)) {
        buckets.set(key, {
          root: root,
          material: child.material,
          castShadow: child.castShadow,
          receiveShadow: child.receiveShadow,
          geometries: []
        });
      }
      const inverse = new THREE.Matrix4().copy(root.matrixWorld).invert();
      const relative = inverse.multiply(child.matrixWorld);
      let geometry = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone();
      geometry.applyMatrix4(relative);
      buckets.get(key).geometries.push(geometry);
      originals.push(child);
    });

    originals.forEach(function (mesh) {
      if (mesh.parent) mesh.parent.remove(mesh);
    });

    buckets.forEach(function (bucket) {
      if (!bucket.geometries.length) return;
      const attributes = ['position', 'normal', 'uv'];
      const merged = new THREE.BufferGeometry();
      attributes.forEach(function (name) {
        let total = 0;
        bucket.geometries.forEach(function (geometry) {
          const attr = geometry.getAttribute(name);
          if (attr) total += attr.array.length;
        });
        if (!total) return;
        const array = new Float32Array(total);
        let offset = 0;
        bucket.geometries.forEach(function (geometry) {
          const attr = geometry.getAttribute(name);
          if (!attr) return;
          array.set(attr.array, offset);
          offset += attr.array.length;
        });
        const itemSize = bucket.geometries[0].getAttribute(name).itemSize;
        merged.setAttribute(name, new THREE.BufferAttribute(array, itemSize));
      });
      const mesh = new THREE.Mesh(merged, bucket.material);
      mesh.userData.mergedAvatar = true;
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      bucket.root.add(mesh);
      bucket.geometries.forEach(function (geometry) { geometry.dispose(); });
    });
  }

  function normalizeAvatarConfig(config, fallbackColor) {
    if (window.ADSProtocol && window.ADSProtocol.sanitizeAvatar) {
      return window.ADSProtocol.sanitizeAvatar(config, fallbackColor);
    }
    return Object.assign({
      skinTone: '#c68863', faceShape: 'oval', eyeColor: '#3b2314',
      hairStyle: 'short', hairColor: '#241611', facialHair: 'none',
      glasses: 'none', bodyBase: 'neutral', bodyType: 'average', height: 1, outfit: 'hoodie',
      shirtColor: fallbackColor || '#0f766e', pantsStyle: 'jeans',
      pantsColor: '#24344d', shoeStyle: 'sneakers', shoeColor: '#f8fafc',
      accessory: 'backpack', accessoryColor: '#134e4a', freckles: false
    }, config || {});
  }

  let fabricTextureCache = null;
  let skinTextureCache = null;
  let hairTextureCache = null;

  function fabricTexture() {
    if (fabricTextureCache) return fabricTextureCache;
    fabricTextureCache = canvasTexture(256, 256, function (ctx, w, h) {
      ctx.fillStyle = '#f4f4f4';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 4) {
        ctx.fillStyle = y % 8 ? 'rgba(0,0,0,.055)' : 'rgba(255,255,255,.16)';
        ctx.fillRect(0, y, w, 2);
      }
      for (let x = 0; x < w; x += 4) {
        ctx.fillStyle = x % 8 ? 'rgba(0,0,0,.035)' : 'rgba(255,255,255,.10)';
        ctx.fillRect(x, 0, 2, h);
      }
    }, 3, 3);
    return fabricTextureCache;
  }

  function skinTexture() {
    if (skinTextureCache) return skinTextureCache;
    skinTextureCache = canvasTexture(256, 256, function (ctx, w, h) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      const random = seededRandom(9182);
      for (let i = 0; i < 5200; i++) {
        ctx.fillStyle = 'rgba(120,72,45,' + (0.018 + random() * 0.035) + ')';
        ctx.fillRect(random() * w, random() * h, 1.4, 1.4);
      }
      for (let i = 0; i < 260; i++) {
        ctx.fillStyle = 'rgba(255,255,255,' + (0.03 + random() * 0.05) + ')';
        ctx.beginPath();
        ctx.arc(random() * w, random() * h, 1 + random() * 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }, 2, 2);
    return skinTextureCache;
  }

  function hairTexture() {
    if (hairTextureCache) return hairTextureCache;
    hairTextureCache = canvasTexture(256, 256, function (ctx, w, h) {
      ctx.fillStyle = '#f2f2f2';
      ctx.fillRect(0, 0, w, h);
      const random = seededRandom(5511);
      for (let i = 0; i < 340; i++) {
        const x = random() * w;
        ctx.strokeStyle = 'rgba(0,0,0,' + (0.10 + random() * 0.20) + ')';
        ctx.lineWidth = 1 + random() * 1.6;
        ctx.beginPath();
        ctx.moveTo(x, -10);
        ctx.bezierCurveTo(x + random() * 18 - 9, h * 0.35, x + random() * 18 - 9, h * 0.7, x + random() * 12 - 6, h + 10);
        ctx.stroke();
      }
    }, 2, 2);
    return hairTextureCache;
  }

  function shiftedColor(hex, lightness, saturation) {
    const color = new THREE.Color(hex);
    if (color.offsetHSL) color.offsetHSL(0, saturation || 0, lightness || 0);
    return color.getHex();
  }

  /*
   * Personagem adulto, proporcional e personalizável.
   * Não é um modelo fotogramétrico: é geometria procedural detalhada,
   * feita para continuar leve e funcionar sem baixar arquivos externos.
   */
    /*
   * Personagens realistas (v4): gerados no aparelho com ara3d a partir
   * dos dados CC0 do MakeHuman — corpo humano de verdade, pele com
   * textura fotográfica, cabelo, roupas com caimento e animação de
   * andar/correr capturada. O personagem procedural da v3 aparece na
   * hora como reserva enquanto o realista é gerado (alguns segundos)
   * e continua sendo usado se o gerador não carregar.
   */
  const realisticCache = new Map();
  let realisticQueue = Promise.resolve();
  let realisticWarned = false;

  function hexRgb(hex) {
    const value = parseInt(String(hex || '#000000').slice(1), 16);
    return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
  }
  function mixHex(hex, target, amount) {
    const a = hexRgb(hex), b = hexRgb(target);
    const channel = function (x, y) {
      return Math.round(x + (y - x) * amount).toString(16).padStart(2, '0');
    };
    return '#' + channel(a.r, b.r) + channel(a.g, b.g) + channel(a.b, b.b);
  }
  function luminance(hex) {
    const c = hexRgb(hex);
    return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
  }
  function nearestEyeColor(hex) {
    const options = {
      '#1f130c': 'blackbrown', '#2b1a12': 'darkbrown', '#3b2314': 'brown',
      '#6b4423': 'brownlight', '#15803d': 'green', '#2563eb': 'blue',
      '#64748b': 'grey', '#0ea5e9': 'lightblue'
    };
    let best = 'darkbrown', bestDist = Infinity;
    const c = hexRgb(hex);
    Object.keys(options).forEach(function (key) {
      const o = hexRgb(key);
      const dist = (c.r - o.r) ** 2 + (c.g - o.g) ** 2 + (c.b - o.b) ** 2;
      if (dist < bestDist) { bestDist = dist; best = options[key]; }
    });
    return best;
  }

  function araCharacterInput(name, cfg) {
    const gender = cfg.bodyBase === 'male' ? 0.86 : cfg.bodyBase === 'female' ? 0.14 : 0.5;
    const female = gender < 0.5;
    const tone = luminance(cfg.skinTone);
    const skinBase = tone > 0.62
      ? (female ? 'young_caucasian_female' : 'young_caucasian_male')
      : tone > 0.42
        ? (female ? 'young_caucasian_female2' : 'young_caucasian_male2')
        : (female ? 'young_african_female' : 'young_african_male');
    const mix = tone > 0.62
      ? { african: 0.08, asian: 0.17, caucasian: 0.75 }
      : tone > 0.42
        ? { african: 0.32, asian: 0.16, caucasian: 0.52 }
        : { african: 0.78, asian: 0.04, caucasian: 0.18 };
    const body = {
      slim: { muscle: 0.32, weight: 0.30 },
      average: { muscle: 0.50, weight: 0.48 },
      athletic: { muscle: 0.78, weight: 0.46 },
      broad: { muscle: 0.62, weight: 0.80 }
    }[cfg.bodyType] || { muscle: 0.5, weight: 0.48 };
    const hair = {
      short: female ? 'bob02' : 'short02', buzz: 'buzz', curly: 'afro01',
      long: 'long01', bun: 'rehmanpolanski_hair_bun_brown',
      ponytail: 'ponytail01', mohawk: 'mohawk', bald: 'none'
    }[cfg.hairStyle] || 'short02';
    const facialHair = {
      none: 'none', mustache: 'mustache', beard: 'short_beard', goatee: 'goatee'
    }[cfg.facialHair] || 'none';
    const tops = {
      hoodie: { top: 'oversized_tee', jacket: 'none' },
      tshirt: { top: 'oversized_tee', jacket: 'none' },
      shirt: { top: female ? 'silk_blouse' : 'school_shirt', jacket: 'none' },
      jacket: { top: 'oversized_tee', jacket: 'racing_jacket' },
      sweater: { top: 'uniform_shirt_long', jacket: 'none' }
    };
    const topChoice = tops[cfg.outfit] || tops.hoodie;
    const accessories = [];
    if (cfg.accessory === 'headphones') accessories.push('headphones');
    if (cfg.glasses === 'sunglasses') accessories.push('sunglasses');
    const faceModifiers = {
      oval: { 'head/head-oval': 0.65 },
      round: { 'head/head-round': 0.65, 'head/head-fat': 0.25 },
      square: { 'head/head-square': 0.65, 'head/head-rectangular': 0.35 },
      long: { 'head/head-oval': 0.45, 'head/head-scale-depth': 0.25 }
    }[cfg.faceShape] || {};
    return {
      params: {
        name: name,
        seed: hashCode(name + cfg.faceShape + cfg.bodyBase) % 100000,
        gender: gender,
        ageYears: 24,
        muscle: body.muscle,
        weight: body.weight,
        height: clamp(0.5 + (cfg.height - 1) * 2.2, 0.08, 0.92),
        proportions: 0.62,
        attractiveness: 0.56,
        african: mix.african, asian: mix.asian, caucasian: mix.caucasian,
        skin: skinBase,
        skinTint: mixHex(cfg.skinTone, '#ffffff', 0.50),
        eyes: nearestEyeColor(cfg.eyeColor),
        hair: hair,
        hairTint: cfg.hairColor,
        hairColor: cfg.hairColor,
        facialHair: female && cfg.bodyBase === 'female' ? 'none' : facialHair,
        beardColor: cfg.hairColor,
        outfit: 'none',
        top: topChoice.top,
        jacket: topChoice.jacket,
        bottom: { jeans: 'baggy_jeans', jogger: 'techwear_pants', shorts: 'cargo_shorts' }[cfg.pantsStyle] || 'baggy_jeans',
        shoes: { sneakers: 'sneakers', boots: 'combat_boots', slipons: 'loafers' }[cfg.shoeStyle] || 'sneakers',
        hat: cfg.accessory === 'cap' ? 'baseball_cap' : 'none',
        carry: cfg.accessory === 'backpack' ? 'backpack' : 'none',
        accessories: accessories,
        earrings: cfg.accessory === 'earrings' ? 'small_hoops' : 'none',
        earringMetal: 'gold',
        modifiers: faceModifiers,
        expression: 'neutral',
        rig: 'game',
        faceBones: true,
        faceShapes: true
      },
      colors: {
        top: cfg.shirtColor,
        jacket: cfg.shirtColor,
        outfit: cfg.shirtColor,
        bottom: cfg.pantsColor,
        shoes: cfg.shoeColor,
        carry: cfg.accessoryColor
      }
    };
  }

  function makeGlassesOverlay(style) {
    const group = new THREE.Group();
    const frame = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.35, metalness: 0.35 });
    const lens = new THREE.MeshStandardMaterial({
      color: 0xbfdbfe, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.22
    });
    [-1, 1].forEach(function (side) {
      let rim;
      if (style === 'round') {
        rim = new THREE.Mesh(new THREE.TorusGeometry(0.031, 0.0035, 8, 28), frame);
      } else {
        rim = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.042, 0.004), frame);
        const glass = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.034, 0.002), lens);
        glass.position.z = 0.001;
        rim.add(glass);
      }
      rim.position.set(0.036 * side, 0, 0);
      group.add(rim);
      const temple = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.004, 0.11), frame);
      temple.position.set(0.070 * side, 0.012, -0.052);
      group.add(temple);
    });
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.004, 0.004), frame);
    bridge.position.y = 0.010;
    group.add(bridge);
    return group;
  }

  function attachRealistic(group, cfg, hero, isClone) {
    if (group.userData.disposed) return;
    const placeholder = group.userData.placeholder;
    if (placeholder) {
      disposeAvatar(placeholder);
      group.userData.placeholder = null;
    }
    const scene = isClone && window.SkeletonUtils
      ? window.SkeletonUtils.clone(hero.scene)
      : hero.scene;
    scene.traverse(function (object) {
      if (object.isMesh) {
        object.castShadow = true;
        object.receiveShadow = true;
        object.frustumCulled = false;
      }
    });
    group.add(scene);
    const mixer = new THREE.AnimationMixer(scene);
    const actions = {};
    ['idle', 'walk', 'run'].forEach(function (id) {
      const clip = hero.clip(id);
      if (!clip) return;
      const action = mixer.clipAction(clip);
      action.enabled = true;
      action.setEffectiveWeight(id === 'idle' ? 1 : 0);
      action.play();
      actions[id] = action;
    });
    let glasses = null, headBone = null;
    if (cfg.glasses === 'round' || cfg.glasses === 'square') {
      glasses = makeGlassesOverlay(cfg.glasses);
      scene.add(glasses);
      scene.traverse(function (object) {
        if (object.isBone && object.name === 'Head') headBone = object;
      });
    }
    if (group.userData.nameSprite) {
      group.userData.nameSprite.position.y = hero.height + 0.26;
      group.userData.nameSprite.visible = true;
    }
    group.userData.avatar = null;
    window.__adsRealisticCount = (window.__adsRealisticCount || 0) + 1;
    group.userData.realistic = {
      hero: hero, scene: scene, mixer: mixer, actions: actions,
      isClone: isClone, speed: 0, glasses: glasses, headBone: headBone,
      blinkOffset: Math.random() * 4
    };
  }

  function queueRealistic(group, name, cfg) {
    if (!window.Ara3D || !window.Ara3D.createCharacter) return;
    const input = araCharacterInput(name, cfg);
    const key = JSON.stringify(input) + '|' + qualityIndex;
    group.userData.realisticKey = key;
    realisticQueue = realisticQueue.then(async function () {
      if (group.userData.disposed) return;
      try {
        let hero = realisticCache.get(key);
        if (!hero) {
          hero = await window.Ara3D.createCharacter(
            input.params,
            {
              animations: ['idle', 'walk', 'run'],
              detail: qualityIndex === 0 ? 'medium' : 'low',
              colors: input.colors
            }
          );
          realisticCache.set(key, hero);
          if (realisticCache.size > 10) {
            const oldest = realisticCache.keys().next().value;
            if (oldest !== key) realisticCache.delete(oldest);
          }
        }
        const isClone = !!hero.__adsUsed;
        hero.__adsUsed = true;
        attachRealistic(group, cfg, hero, isClone);
      } catch (error) {
        console.warn('Não consegui gerar o personagem realista; mantendo o reserva.', error);
        if (!realisticWarned && overlay) {
          realisticWarned = true;
          overlay.textContent = 'Não consegui baixar o gerador de personagens realistas. Mostrando o personagem reserva; verifique a internet e recarregue.';
          overlay.classList.remove('hidden');
        }
      }
    });
  }

  function makeAvatar(name, color, config) {
    const cfg = normalizeAvatarConfig(config, color);
    const group = new THREE.Group();
    const placeholder = makeProceduralAvatar(name, color, cfg);
    group.add(placeholder);
    group.userData.placeholder = placeholder;
    group.userData.avatar = placeholder.userData.avatar;
    const nameSprite = makeNameSprite(name, cfg.shirtColor);
    nameSprite.scale.set(1.08, 0.27, 1);
    nameSprite.position.y = 2.02;
    nameSprite.visible = false;
    group.add(nameSprite);
    group.userData.nameSprite = nameSprite;
    queueRealistic(group, name, cfg);
    return group;
  }

  function animateRealistic(group, speed, dt, t) {
    const data = group.userData.realistic;
    data.speed = damp(data.speed, speed, 7, dt);
    const s = data.speed;
    const weights = {
      idle: clamp(1 - s / 1.35, 0, 1),
      walk: clamp(s / 1.35, 0, 1) * clamp(1 - Math.max(0, s - 1.9) / 1.7, 0, 1),
      run: clamp((s - 1.9) / 1.7, 0, 1)
    };
    Object.keys(data.actions).forEach(function (id) {
      data.actions[id].setEffectiveWeight(weights[id] || 0);
    });
    if (data.actions.walk) data.actions.walk.timeScale = clamp(s / 1.5, 0.55, 1.5);
    if (data.actions.run) data.actions.run.timeScale = clamp(s / 3.7, 0.7, 1.35);
    data.mixer.update(dt);
    if (!data.isClone && data.hero.update) data.hero.update(dt);
    if (data.isClone) {
      const blinkCycle = (t + data.blinkOffset) % 3.9;
      const blink = blinkCycle < 0.11 ? 1 : 0;
      data.scene.traverse(function (object) {
        if (object.isMesh && object.morphTargetDictionary) {
          ['eyeBlinkLeft', 'eyeBlinkRight'].forEach(function (shape) {
            const index = object.morphTargetDictionary[shape];
            if (index !== undefined) object.morphTargetInfluences[index] = blink;
          });
        }
      });
    }
    if (data.glasses && data.headBone) {
      const position = new THREE.Vector3();
      const quaternion = new THREE.Quaternion();
      data.headBone.getWorldPosition(position);
      data.headBone.getWorldQuaternion(quaternion);
      const offset = new THREE.Vector3(0, 0.045, 0.105).applyQuaternion(quaternion);
      position.add(offset);
      data.scene.worldToLocal(position);
      const sceneQuaternion = new THREE.Quaternion();
      data.scene.getWorldQuaternion(sceneQuaternion);
      data.glasses.position.copy(position);
      data.glasses.quaternion.copy(sceneQuaternion.invert().multiply(quaternion));
    }
  }

  function makeProceduralAvatar(name, color, config) {
    const cfg = normalizeAvatarConfig(config, color);
    const hash = hashCode(name + cfg.shirtColor + cfg.hairStyle);
    const random = seededRandom(hash);
    const group = new THREE.Group();
    const body = new THREE.Group();
    group.add(body);

    const bodyFactors = {
      slim: { shoulder: 0.88, torso: 0.86, limb: 0.86, hip: 0.90 },
      average: { shoulder: 1, torso: 1, limb: 1, hip: 1 },
      athletic: { shoulder: 1.12, torso: 1.04, limb: 1.10, hip: 0.96 },
      broad: { shoulder: 1.10, torso: 1.20, limb: 1.08, hip: 1.14 }
    }[cfg.bodyType] || { shoulder: 1, torso: 1, limb: 1, hip: 1 };

    group.scale.set(0.98 + (cfg.height - 1) * 0.25, cfg.height, 0.98 + (cfg.height - 1) * 0.25);

    const skin = material(shiftedColor(cfg.skinTone, -0.028, 0.018), 0.62, 0, { map: skinTexture() });
    const skinShadow = material(shiftedColor(cfg.skinTone, -0.055, 0.01), 0.62, 0, { map: skinTexture() });
    const skinLight = material(shiftedColor(cfg.skinTone, 0.045, -0.01), 0.55, 0, { map: skinTexture() });
    const hair = material(new THREE.Color(cfg.hairColor).getHex(), 0.78, 0, { map: hairTexture() });
    const hairDark = material(shiftedColor(cfg.hairColor, -0.045, 0), 0.84, 0, { map: hairTexture() });
    const shirt = material(new THREE.Color(cfg.shirtColor).getHex(), 0.82, 0, { map: fabricTexture() });
    const shirtDark = material(shiftedColor(cfg.shirtColor, -0.075, 0.01), 0.86, 0, { map: fabricTexture() });
    const shirtLight = material(shiftedColor(cfg.shirtColor, 0.07, -0.01), 0.78, 0, { map: fabricTexture() });
    const pants = material(new THREE.Color(cfg.pantsColor).getHex(), 0.88, 0, { map: fabricTexture() });
    const pantsDark = material(shiftedColor(cfg.pantsColor, -0.06, 0), 0.9, 0, { map: fabricTexture() });
    const shoe = material(new THREE.Color(cfg.shoeColor).getHex(), 0.58, 0, { map: fabricTexture() });
    const shoeDark = material(shiftedColor(cfg.shoeColor, -0.09, 0), 0.66);
    const accessory = material(new THREE.Color(cfg.accessoryColor).getHex(), 0.72, 0, { map: fabricTexture() });
    const accessoryDark = material(shiftedColor(cfg.accessoryColor, -0.08, 0), 0.78, 0, { map: fabricTexture() });
    const white = material(0xffffff, 0.38);
    const dark = material(0x111827, 0.5);
    const lip = material(shiftedColor(cfg.skinTone, -0.10, 0.16), 0.52);
    const eyeWhite = material(0xf8fafc, 0.28);
    const iris = material(new THREE.Color(cfg.eyeColor).getHex(), 0.24);

    const contact = new THREE.Mesh(
      geometry('plane', 0.72, 0.72),
      new THREE.MeshBasicMaterial({
        map: makeSoftCircleTexture(),
        color: 0x000000,
        transparent: true,
        opacity: 0.22,
        depthWrite: false
      })
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.y = 0.012;
    contact.renderOrder = 1;
    group.add(contact);

    function makeShoe(parent, side) {
      const shoeGroup = new THREE.Group();
      shoeGroup.position.set(0, -0.405, 0.018);
      parent.add(shoeGroup);
      if (cfg.shoeStyle === 'boots') {
        cylinder(shoeGroup, 0.068, 0.075, 0.24, shoeDark, 0, 0.13, -0.015, { segments: 16 });
        roundedSlab(shoeGroup, 0.115, 0.30, 0.075, 0.035, shoe, 0, -0.015, 0.055);
        roundedSlab(shoeGroup, 0.12, 0.315, 0.045, 0.025, dark, 0, -0.062, 0.055);
        box(shoeGroup, 0.10, 0.055, 0.07, dark, 0, -0.075, -0.065);
      } else if (cfg.shoeStyle === 'slipons') {
        roundedSlab(shoeGroup, 0.105, 0.285, 0.065, 0.04, shoe, 0, -0.018, 0.052);
        roundedSlab(shoeGroup, 0.11, 0.30, 0.035, 0.025, white, 0, -0.058, 0.052);
        sphere(shoeGroup, 0.055, shoe, 0, 0.018, 0.145, { scale: [0.95, 0.55, 1.1] });
      } else {
        roundedSlab(shoeGroup, 0.112, 0.30, 0.075, 0.04, shoe, 0, -0.012, 0.055);
        roundedSlab(shoeGroup, 0.118, 0.315, 0.042, 0.025, white, 0, -0.06, 0.055);
        sphere(shoeGroup, 0.058, shoeLightMaterial(), 0, 0.012, 0.155, { scale: [0.95, 0.58, 1.05] });
        roundedPanel(shoeGroup, 0.075, 0.10, 0.025, 0.02, shirt, 0, 0.045, 0.055,
          { rotation: [-0.45, 0, 0] });
        for (let i = 0; i < 3; i++) {
          box(shoeGroup, 0.072, 0.008, 0.014, white, 0, 0.052 + i * 0.018, 0.035 + i * 0.035,
            { rotation: [-0.45, 0, i % 2 ? 0.22 : -0.22], cast: false });
        }
      }
      return shoeGroup;
    }
    function shoeLightMaterial() {
      return material(shiftedColor(cfg.shoeColor, 0.06, -0.01), 0.55);
    }

    function makeLeg(side) {
      const pivot = new THREE.Group();
      pivot.position.set(0.105 * bodyFactors.hip * side, 0.88, 0);
      body.add(pivot);

      if (cfg.pantsStyle === 'shorts') {
        cylinder(pivot, 0.088 * bodyFactors.limb, 0.078 * bodyFactors.limb, 0.25, pants,
          0, -0.125, 0, { segments: 18 });
        cylinder(pivot, 0.082 * bodyFactors.limb, 0.082 * bodyFactors.limb, 0.045, pantsDark,
          0, -0.255, 0, { segments: 18 });
        cylinder(pivot, 0.070 * bodyFactors.limb, 0.056 * bodyFactors.limb, 0.19, skin,
          0, -0.345, 0, { segments: 18 });
      } else {
        cylinder(pivot, 0.090 * bodyFactors.limb, 0.066 * bodyFactors.limb, 0.44, pants,
          0, -0.22, 0, { segments: 18 });
        sphere(pivot, 0.082 * bodyFactors.limb, pants, 0, -0.055, 0.018,
          { scale: [1, 1.18, 0.92], widthSeg: 18, heightSeg: 12 });
      }

      const knee = new THREE.Group();
      knee.position.set(0, -0.44, 0);
      pivot.add(knee);
      sphere(knee, 0.058 * bodyFactors.limb, cfg.pantsStyle === 'shorts' ? skin : pants,
        0, 0, 0.012, { scale: [1, 0.9, 0.9], widthSeg: 16, heightSeg: 12 });
      const shinMaterial = cfg.pantsStyle === 'shorts' ? skin : pants;
      cylinder(knee, 0.058 * bodyFactors.limb, 0.040 * bodyFactors.limb, 0.39, shinMaterial,
        0, -0.195, -0.004, { segments: 18 });
      sphere(knee, 0.058 * bodyFactors.limb, shinMaterial, 0, -0.13, -0.035,
        { scale: [0.92, 1.35, 0.82], widthSeg: 16, heightSeg: 12 });
      if (cfg.pantsStyle === 'jogger') {
        cylinder(knee, 0.047, 0.047, 0.075, pantsDark, 0, -0.365, 0, { segments: 16 });
      } else if (cfg.pantsStyle === 'jeans') {
        cylinder(knee, 0.047, 0.050, 0.045, pantsDark, 0, -0.375, 0, { segments: 16 });
      }
      makeShoe(knee, side);
      return { pivot: pivot, knee: knee };
    }

    function makeHand(parent, side) {
      const hand = new THREE.Group();
      hand.position.set(0, -0.295, 0.004);
      parent.add(hand);
      roundedPanel(hand, 0.072, 0.105, 0.032, 0.025, skin, 0, -0.035, 0);
      for (let i = 0; i < 4; i++) {
        const length = [0.055, 0.068, 0.064, 0.048][i];
        cylinder(hand, 0.0085, 0.0075, length, skin,
          -0.026 + i * 0.017, -0.105 - length / 2 + 0.018, 0.002,
          { segments: 8, cast: false });
      }
      cylinder(hand, 0.010, 0.008, 0.055, skin, 0.043 * side, -0.055, 0.012,
        { rotation: [0.25, 0, side * -0.65], segments: 8, cast: false });
      return hand;
    }

    function makeArm(side) {
      const pivot = new THREE.Group();
      pivot.position.set(0.255 * bodyFactors.shoulder * side, 1.405, 0);
      pivot.rotation.z = side * 0.075;
      body.add(pivot);

      const longSleeve = cfg.outfit !== 'tshirt';
      sphere(pivot, 0.082 * bodyFactors.limb, shirt, 0, -0.015, 0,
        { scale: [1, 1.05, 0.95], widthSeg: 20, heightSeg: 14 });
      if (longSleeve) {
        cylinder(pivot, 0.070 * bodyFactors.limb, 0.056 * bodyFactors.limb, 0.31, shirt,
          0.006 * side, -0.155, 0, { segments: 18 });
      } else {
        cylinder(pivot, 0.070 * bodyFactors.limb, 0.062 * bodyFactors.limb, 0.16, shirt,
          0.004 * side, -0.085, 0, { segments: 18 });
        cylinder(pivot, 0.056 * bodyFactors.limb, 0.048 * bodyFactors.limb, 0.17, skin,
          0.008 * side, -0.235, 0, { segments: 18 });
      }

      const elbow = new THREE.Group();
      elbow.position.set(0.010 * side, -0.31, 0);
      pivot.add(elbow);
      sphere(elbow, 0.050 * bodyFactors.limb, longSleeve ? shirt : skin, 0, 0, 0,
        { widthSeg: 16, heightSeg: 12 });
      cylinder(elbow, 0.055 * bodyFactors.limb, 0.041 * bodyFactors.limb, 0.28,
        longSleeve ? shirt : skin, 0.004 * side, -0.14, 0.002, { segments: 18 });
      sphere(elbow, 0.052 * bodyFactors.limb, longSleeve ? shirt : skin, 0, -0.09, -0.018,
        { scale: [0.92, 1.3, 0.85], widthSeg: 16, heightSeg: 12 });
      if (longSleeve) {
        cylinder(elbow, 0.043, 0.043, 0.055, shirtDark, 0.006 * side, -0.265, 0.003, { segments: 16 });
      }
      makeHand(elbow, side);
      return { pivot: pivot, elbow: elbow };
    }

    const legL = makeLeg(-1);
    const legR = makeLeg(1);
    const armL = makeArm(-1);
    const armR = makeArm(1);

    // Pelve, abdômen, peito e ombros em proporções adultas.
    roundedSlab(body, 0.345 * bodyFactors.hip, 0.225, 0.22, 0.075, pants, 0, 0.905, 0);
    roundedSlab(body, 0.355 * bodyFactors.hip, 0.235, 0.075, 0.035, pantsDark, 0, 1.005, 0);
    box(body, 0.075, 0.045, 0.018, material(0xd6b25e, 0.35, 0.65), 0, 1.005, 0.122, { cast: false });
    [-0.115, 0.115].forEach(function (x) {
      roundedPanel(body, 0.085, 0.11, 0.018, 0.025, pantsDark, x * bodyFactors.hip, 0.925, 0.112,
        { rotation: [0, 0, x < 0 ? 0.18 : -0.18], cast: false });
    });

    const abdomen = cylinder(body, 0.168 * bodyFactors.torso, 0.148 * bodyFactors.torso, 0.36, shirt,
      0, 1.145, 0, { segments: 28 });
    abdomen.scale.z = 0.68;
    const chest = cylinder(body, 0.196 * bodyFactors.torso, 0.168 * bodyFactors.torso, 0.34, shirt,
      0, 1.335, 0, { segments: 28 });
    chest.scale.z = 0.66;
    const shoulders = cylinder(body, 0.088, 0.088, 0.50 * bodyFactors.shoulder, shirt,
      0, 1.435, 0, { rotation: [0, 0, Math.PI / 2], segments: 20 });
    shoulders.scale.z = 0.82;
    [-0.085, 0.085].forEach(function (x) {
      sphere(body, 0.085 * bodyFactors.torso, shirt, x, 1.365, 0.082,
        { scale: [1.05, 0.82, 0.55], widthSeg: 18, heightSeg: 12 });
    });

    // Detalhes de cada roupa.
    if (cfg.outfit === 'hoodie') {
      const hood = sphere(body, 0.145, shirtDark, 0, 1.50, -0.105,
        { scale: [1.08, 0.78, 0.72], widthSeg: 22, heightSeg: 16 });
      hood.rotation.x = 0.25;
      roundedPanel(body, 0.20, 0.13, 0.035, 0.045, shirtDark, 0, 1.075, 0.112);
      box(body, 0.018, 0.34, 0.014, shirtLight, 0, 1.29, 0.128, { cast: false });
      [-0.035, 0.035].forEach(function (x) {
        cylinder(body, 0.006, 0.006, 0.13, white, x, 1.405, 0.128,
          { rotation: [0.12, 0, x < 0 ? 0.10 : -0.10], segments: 6, cast: false });
      });
    } else if (cfg.outfit === 'tshirt') {
      addMesh(body, geometry('torus', 0.082, 0.016, 8, 24), shirtDark, 0, 1.485, 0.018,
        { rotation: [Math.PI / 2.25, 0, 0], scale: [1, 0.72, 1], cast: false });
      roundedPanel(body, 0.19, 0.16, 0.018, 0.035, shirtLight, 0, 1.315, 0.126, { cast: false });
      box(body, 0.13, 0.028, 0.012, white, 0, 1.335, 0.14, { cast: false });
      box(body, 0.09, 0.022, 0.012, white, 0, 1.285, 0.14, { cast: false });
    } else if (cfg.outfit === 'shirt') {
      box(body, 0.035, 0.42, 0.016, shirtLight, 0, 1.27, 0.13, { cast: false });
      for (let i = 0; i < 5; i++) {
        sphere(body, 0.011, white, 0, 1.43 - i * 0.085, 0.143, { cast: false });
      }
      [-1, 1].forEach(function (side) {
        const collar = roundedPanel(body, 0.11, 0.16, 0.018, 0.025, shirtDark,
          0.062 * side, 1.475, 0.095, { rotation: [0.18, side * 0.28, side * -0.38] });
        collar.castShadow = false;
      });
      roundedPanel(body, 0.09, 0.10, 0.016, 0.02, shirtDark, -0.105, 1.345, 0.122, { cast: false });
    } else if (cfg.outfit === 'jacket') {
      roundedPanel(body, 0.20, 0.43, 0.025, 0.035, white, 0, 1.27, 0.118);
      [-1, 1].forEach(function (side) {
        roundedPanel(body, 0.15, 0.46, 0.035, 0.04, shirt, 0.115 * side, 1.27, 0.112,
          { rotation: [0, side * -0.10, side * 0.035] });
        box(body, 0.016, 0.42, 0.014, material(0xd6b25e, 0.35, 0.65),
          0.045 * side, 1.27, 0.14, { cast: false });
      });
      addMesh(body, geometry('torus', 0.105, 0.028, 8, 24), shirtDark, 0, 1.49, -0.005,
        { rotation: [Math.PI / 2.15, 0, 0], scale: [1, 0.72, 1] });
    } else if (cfg.outfit === 'sweater') {
      addMesh(body, geometry('torus', 0.088, 0.028, 10, 24), shirtDark, 0, 1.49, 0.008,
        { rotation: [Math.PI / 2.2, 0, 0], scale: [1, 0.72, 1] });
      [1.18, 1.27, 1.36].forEach(function (y, i) {
        const stripe = cylinder(body, 0.184 - i * 0.006, 0.184 - i * 0.006, 0.035,
          i === 1 ? white : shirtDark, 0, y, 0, { segments: 28, cast: false });
        stripe.scale.z = 0.675;
        stripe.scale.x = bodyFactors.torso;
      });
      const hem = cylinder(body, 0.158, 0.162, 0.075, shirtDark, 0, 1.005, 0, { segments: 28 });
      hem.scale.z = 0.68;
      hem.scale.x = bodyFactors.torso;
    }

    // Pescoço e trapézio.
    cylinder(body, 0.052, 0.062, 0.17, skin, 0, 1.535, 0.004, { segments: 18 });
    [-0.105, 0.105].forEach(function (x) {
      sphere(body, 0.075, skin, x, 1.485, -0.01,
        { scale: [1.25, 0.55, 0.85], widthSeg: 16, heightSeg: 12 });
    });

    const head = new THREE.Group();
    head.position.set(0, 1.695, 0.004);
    body.add(head);

    const faceScales = {
      oval: [0.86, 1.12, 0.92],
      round: [0.98, 1.02, 0.94],
      square: [0.94, 1.05, 0.92],
      long: [0.80, 1.22, 0.90]
    };
    const faceScale = faceScales[cfg.faceShape] || faceScales.oval;
    sphere(head, 0.135, skin, 0, 0.018, 0,
      { scale: faceScale, widthSeg: 36, heightSeg: 26 });
    sphere(head, 0.105, skin, 0, -0.072, 0.026,
      { scale: [faceScale[0] * 0.88, 0.92, 0.86], widthSeg: 30, heightSeg: 22 });
    if (cfg.faceShape === 'square') {
      roundedPanel(head, 0.17, 0.13, 0.13, 0.045, skin, 0, -0.105, 0.018);
    }
    sphere(head, 0.052, skin, 0, -0.145, 0.062,
      { scale: [0.92, 0.62, 0.78], widthSeg: 18, heightSeg: 12 });
    [-0.072, 0.072].forEach(function (x) {
      sphere(head, 0.052, skinLight, x, -0.045, 0.082,
        { scale: [0.9, 0.72, 0.62], widthSeg: 18, heightSeg: 12, cast: false });
    });

    // Orelhas com parte interna.
    [-1, 1].forEach(function (side) {
      sphere(head, 0.043, skin, 0.118 * side, -0.008, 0.002,
        { scale: [0.38, 0.82, 0.58], widthSeg: 16, heightSeg: 12 });
      sphere(head, 0.026, skinShadow, 0.132 * side, -0.006, 0.008,
        { scale: [0.25, 0.62, 0.42], widthSeg: 12, heightSeg: 10, cast: false });
    });

    // Olhos completos: branco, íris, pupila, brilho, pálpebra e sobrancelha.
    const eyes = [];
    [-1, 1].forEach(function (side) {
      const eyeGroup = new THREE.Group();
      eyeGroup.userData.noMerge = true;
      eyeGroup.position.set(0.047 * side, 0.026, 0.121);
      head.add(eyeGroup);
      sphere(eyeGroup, 0.0215, eyeWhite, 0, 0, 0,
        { scale: [1.28, 0.72, 0.48], widthSeg: 18, heightSeg: 12, cast: false });
      sphere(eyeGroup, 0.0105, iris, 0, 0.001, 0.0095,
        { scale: [1, 1, 0.42], widthSeg: 16, heightSeg: 12, cast: false });
      sphere(eyeGroup, 0.0052, dark, 0, 0.001, 0.0145,
        { scale: [1, 1, 0.4], widthSeg: 12, heightSeg: 8, cast: false });
      sphere(eyeGroup, 0.0028, white, 0.0035, 0.005, 0.017,
        { widthSeg: 8, heightSeg: 6, cast: false });
      const lid = addMesh(eyeGroup, geometry('torus', 0.024, 0.0038, 6, 20, Math.PI),
        skinShadow, 0, 0.004, 0.009, { cast: false });
      lid.scale.set(1.18, 0.62, 1);
      box(head, 0.052, 0.009, 0.010, hair, 0.049 * side, 0.066, 0.129,
        { rotation: [0, side * -0.08, side * -0.10], cast: false });
      eyes.push(eyeGroup);
    });

    // Nariz e boca.
    cylinder(head, 0.012, 0.018, 0.075, skin, 0, -0.018, 0.124,
      { rotation: [0.18, 0, 0], segments: 12, cast: false });
    sphere(head, 0.021, skinLight, 0, -0.055, 0.132,
      { scale: [1.05, 0.78, 0.82], widthSeg: 16, heightSeg: 12, cast: false });
    [-0.014, 0.014].forEach(function (x) {
      sphere(head, 0.0055, skinShadow, x, -0.069, 0.137, { cast: false });
    });
    sphere(head, 0.030, lip, 0, -0.104, 0.112,
      { scale: [1.35, 0.34, 0.48], widthSeg: 18, heightSeg: 10, cast: false });
    sphere(head, 0.027, lip, 0, -0.119, 0.110,
      { scale: [1.22, 0.42, 0.48], widthSeg: 18, heightSeg: 10, cast: false });
    box(head, 0.052, 0.004, 0.006, skinShadow, 0, -0.111, 0.126, { cast: false });

    if (cfg.freckles) {
      const freckleMaterial = material(shiftedColor(cfg.skinTone, -0.16, 0.08), 0.7);
      for (let i = 0; i < 18; i++) {
        const side = i % 2 ? 1 : -1;
        const x = side * (0.018 + random() * 0.062);
        const y = -0.052 - random() * 0.035;
        sphere(head, 0.0028 + random() * 0.0018, freckleMaterial, x, y, 0.129 - Math.abs(x) * 0.18,
          { widthSeg: 6, heightSeg: 5, cast: false });
      }
    }

    // Barba, bigode e cavanhaque.
    if (cfg.facialHair === 'mustache' || cfg.facialHair === 'beard' || cfg.facialHair === 'goatee') {
      [-1, 1].forEach(function (side) {
        sphere(head, 0.026, hair, 0.026 * side, -0.092, 0.121,
          { scale: [1.35, 0.42, 0.55], rotation: [0, 0, side * -0.16], widthSeg: 14, heightSeg: 10 });
      });
    }
    if (cfg.facialHair === 'beard') {
      sphere(head, 0.108, hair, 0, -0.105, 0.035,
        { scale: [0.92, 0.86, 0.82], widthSeg: 26, heightSeg: 18 });
      sphere(head, 0.082, skin, 0, -0.072, 0.071,
        { scale: [0.88, 0.82, 0.72], widthSeg: 22, heightSeg: 16, cast: false });
      sphere(head, 0.030, lip, 0, -0.108, 0.116,
        { scale: [1.3, 0.36, 0.48], widthSeg: 16, heightSeg: 10, cast: false });
      [-1, 1].forEach(function (side) {
        sphere(head, 0.055, hair, 0.083 * side, -0.075, 0.045,
          { scale: [0.55, 1.05, 0.78], widthSeg: 16, heightSeg: 12 });
      });
    } else if (cfg.facialHair === 'goatee') {
      sphere(head, 0.045, hair, 0, -0.145, 0.082,
        { scale: [0.92, 1.05, 0.62], widthSeg: 18, heightSeg: 12 });
    }

    // Óculos.
    if (cfg.glasses !== 'none') {
      const frameMaterial = cfg.glasses === 'sunglasses' ? dark : material(0x1f2937, 0.38, 0.35);
      const lensMaterial = material(cfg.glasses === 'sunglasses' ? 0x111827 : 0xbfe8ff, 0.12, 0.05, {
        transparent: true,
        opacity: cfg.glasses === 'sunglasses' ? 0.82 : 0.22,
        side: THREE.DoubleSide
      });
      [-1, 1].forEach(function (side) {
        const lensGroup = new THREE.Group();
        lensGroup.position.set(0.049 * side, 0.028, 0.145);
        head.add(lensGroup);
        if (cfg.glasses === 'round') {
          addMesh(lensGroup, geometry('torus', 0.034, 0.0045, 8, 28), frameMaterial, 0, 0, 0, { cast: false });
          const lens = addMesh(lensGroup, geometry('plane', 0.062, 0.062), lensMaterial, 0, 0, -0.002,
            { cast: false, receive: false });
          lens.renderOrder = 3;
        } else {
          roundedPanel(lensGroup, 0.072, 0.052, 0.008, 0.014, lensMaterial, 0, 0, 0, { cast: false });
          box(lensGroup, 0.076, 0.007, 0.008, frameMaterial, 0, 0.029, 0.004, { cast: false });
          box(lensGroup, 0.076, 0.007, 0.008, frameMaterial, 0, -0.029, 0.004, { cast: false });
          box(lensGroup, 0.007, 0.052, 0.008, frameMaterial, -0.038, 0, 0.004, { cast: false });
          box(lensGroup, 0.007, 0.052, 0.008, frameMaterial, 0.038, 0, 0.004, { cast: false });
        }
        cylinder(head, 0.004, 0.004, 0.13, frameMaterial, 0.105 * side, 0.045, 0.065,
          { rotation: [Math.PI / 2, 0, 0], segments: 6, cast: false });
      });
      box(head, 0.026, 0.006, 0.008, frameMaterial, 0, 0.040, 0.149, { cast: false });
    }

    // Cabelos: volume, laterais, franja/fios e estilos presos/longos.
    const hairGroup = new THREE.Group();
    head.add(hairGroup);
    function hairCap(radius, y, z, scale, thetaLength) {
      const cap = addMesh(hairGroup,
        geometry('sphere', radius, 32, 20, 0, Math.PI * 2, 0, thetaLength || Math.PI * 0.58),
        hair, 0, y, z, { scale: scale, widthSeg: 32, heightSeg: 20 });
      cap.rotation.x = -0.10;
      return cap;
    }
    function hairStrands(count, y, z, spread) {
      for (let i = 0; i < count; i++) {
        const x = -spread + (2 * spread * i) / Math.max(1, count - 1);
        cylinder(hairGroup, 0.006, 0.003, 0.075, i % 2 ? hair : hairDark,
          x, y - Math.abs(x) * 0.10, z - Math.abs(x) * 0.18,
          { rotation: [0.42, 0, x * 1.4], segments: 6, cast: false });
      }
    }

    if (cfg.hairStyle === 'short') {
      hairCap(0.142, 0.042, -0.012, [0.92, 1.02, 0.96], Math.PI * 0.50);
      [-1, 1].forEach(function (side) {
        sphere(hairGroup, 0.070, hair, 0.104 * side, 0.035, -0.018,
          { scale: [0.48, 1.05, 0.88], widthSeg: 18, heightSeg: 12 });
      });
      const fringe = sphere(hairGroup, 0.058, hair, 0.018, 0.108, 0.092,
        { scale: [1.55, 0.42, 0.68], widthSeg: 20, heightSeg: 12 });
      fringe.rotation.z = -0.10;
    } else if (cfg.hairStyle === 'buzz') {
      hairCap(0.139, 0.034, -0.008, [0.90, 1.04, 0.94], Math.PI * 0.54);
    } else if (cfg.hairStyle === 'curly') {
      hairCap(0.140, 0.046, -0.014, [0.94, 1.0, 0.96], Math.PI * 0.50);
      for (let i = 0; i < 30; i++) {
        const angle = random() * Math.PI * 2;
        const ring = 0.045 + random() * 0.075;
        sphere(hairGroup, 0.026 + random() * 0.018, i % 3 ? hair : hairDark,
          Math.cos(angle) * ring,
          0.105 + random() * 0.075 - Math.abs(Math.sin(angle)) * 0.025,
          Math.sin(angle) * ring * 0.82 - 0.012,
          { widthSeg: 12, heightSeg: 9 });
      }
      [-1, 1].forEach(function (side) {
        sphere(hairGroup, 0.052, hair, 0.108 * side, 0.045, -0.01,
          { scale: [0.55, 1.0, 0.85], widthSeg: 14, heightSeg: 10 });
      });
    } else if (cfg.hairStyle === 'long') {
      hairCap(0.145, 0.044, -0.016, [0.94, 1.04, 0.97], Math.PI * 0.54);
      roundedPanel(hairGroup, 0.24, 0.58, 0.075, 0.09, hair, 0, -0.20, -0.105);
      [-1, 1].forEach(function (side) {
        roundedPanel(hairGroup, 0.075, 0.48, 0.055, 0.035, hair,
          0.118 * side, -0.16, 0.018, { rotation: [0, 0, side * 0.04] });
      });
    } else if (cfg.hairStyle === 'bun') {
      hairCap(0.141, 0.042, -0.012, [0.91, 1.02, 0.95], Math.PI * 0.50);
      sphere(hairGroup, 0.066, hair, 0, 0.155, -0.105, { widthSeg: 20, heightSeg: 14 });
      addMesh(hairGroup, geometry('torus', 0.045, 0.012, 8, 20), accessory,
        0, 0.125, -0.092, { rotation: [Math.PI / 2.4, 0, 0], cast: false });
    } else if (cfg.hairStyle === 'ponytail') {
      hairCap(0.141, 0.042, -0.012, [0.91, 1.02, 0.95], Math.PI * 0.50);
      sphere(hairGroup, 0.052, hair, 0, 0.125, -0.115, { widthSeg: 18, heightSeg: 12 });
      cylinder(hairGroup, 0.045, 0.026, 0.42, hair, 0, -0.08, -0.145,
        { rotation: [0.16, 0, 0], segments: 16 });
      sphere(hairGroup, 0.030, hairDark, 0, -0.29, -0.178, { scale: [0.9, 1.25, 0.9] });
      addMesh(hairGroup, geometry('torus', 0.040, 0.011, 8, 20), accessory,
        0, 0.105, -0.112, { rotation: [Math.PI / 2.3, 0, 0], cast: false });
    } else if (cfg.hairStyle === 'mohawk') {
      hairCap(0.139, 0.032, -0.008, [0.90, 1.03, 0.94], Math.PI * 0.54);
      for (let i = 0; i < 9; i++) {
        const z = 0.085 - i * 0.024;
        const h = 0.075 + Math.sin(i / 8 * Math.PI) * 0.055;
        roundedPanel(hairGroup, 0.035, h, 0.045, 0.016, i % 2 ? hair : hairDark,
          0, 0.145 + h / 2, z, { rotation: [-0.12 + i * 0.025, 0, 0] });
      }
    }

    // Acessórios.
    if (cfg.accessory === 'backpack') {
      const backpack = new THREE.Group();
      backpack.position.set(0, 1.205, -0.185);
      body.add(backpack);
      roundedPanel(backpack, 0.34, 0.46, 0.17, 0.085, accessory, 0, 0, 0);
      roundedPanel(backpack, 0.24, 0.25, 0.055, 0.055, accessoryDark, 0, -0.055, -0.105);
      box(backpack, 0.25, 0.018, 0.014, white, 0, 0.105, -0.105, { cast: false });
      addMesh(backpack, geometry('torus', 0.055, 0.012, 8, 20, Math.PI), accessoryDark,
        0, 0.245, 0, { cast: false });
      [-1, 1].forEach(function (side) {
        box(body, 0.045, 0.38, 0.018, accessoryDark, 0.115 * side, 1.30, 0.118,
          { rotation: [0, 0, side * -0.06], cast: false });
      });
    } else if (cfg.accessory === 'cap') {
      const cap = addMesh(head, geometry('sphere', 0.148, 32, 18, 0, Math.PI * 2, 0, Math.PI * 0.52),
        accessory, 0, 0.055, -0.008, { scale: [0.94, 0.92, 0.98] });
      cap.rotation.x = -0.06;
      roundedSlab(head, 0.20, 0.17, 0.018, 0.055, accessoryDark, 0, 0.075, 0.155,
        { rotation: [0.10, 0, 0] });
      sphere(head, 0.020, accessoryDark, 0, 0.188, -0.01, { cast: false });
    } else if (cfg.accessory === 'headphones') {
      const band = addMesh(head, geometry('torus', 0.145, 0.016, 10, 32, Math.PI),
        accessoryDark, 0, 0.035, 0, { rotation: [0, 0, 0] });
      band.scale.set(0.92, 1.05, 1);
      [-1, 1].forEach(function (side) {
        cylinder(head, 0.058, 0.058, 0.045, accessory, 0.132 * side, 0.005, 0,
          { rotation: [0, 0, Math.PI / 2], segments: 20 });
        cylinder(head, 0.040, 0.040, 0.050, dark, 0.136 * side, 0.005, 0,
          { rotation: [0, 0, Math.PI / 2], segments: 18 });
      });
    } else if (cfg.accessory === 'earrings') {
      [-1, 1].forEach(function (side) {
        addMesh(head, geometry('torus', 0.020, 0.004, 8, 20), material(0xd6b25e, 0.28, 0.8),
          0.132 * side, -0.055, 0.006, { rotation: [0, Math.PI / 2, 0], cast: false });
      });
    }

    mergeAvatarMeshes(group, [
      body, head, hairGroup,
      armL.pivot, armL.elbow, armR.pivot, armR.elbow,
      legL.pivot, legL.knee, legR.pivot, legR.knee
    ]);

    const nameSprite = makeNameSprite(name, cfg.shirtColor);
    nameSprite.scale.set(1.08, 0.27, 1);
    nameSprite.position.y = 2.02;
    group.add(nameSprite);
    group.userData.avatar = {
      body: body,
      head: head,
      hairGroup: hairGroup,
      armL: armL.pivot,
      armR: armR.pivot,
      elbowL: armL.elbow,
      elbowR: armR.elbow,
      legL: legL.pivot,
      legR: legR.pivot,
      kneeL: legL.knee,
      kneeR: legR.knee,
      eyes: eyes,
      config: cfg,
      phase: random() * Math.PI * 2,
      blinkOffset: random() * 4,
      speed: 0
    };
    return group;
  }

  function animateAvatar(group, speed, dt, t) {
    if (!group) return;
    if (group.userData.realistic) { animateRealistic(group, speed, dt, t); return; }
    if (!group.userData.avatar) return;
    const parts = group.userData.avatar;
    parts.speed = damp(parts.speed, speed, 8, dt);
    const movingAmount = clamp(parts.speed / 3.2, 0, 1);
    parts.phase += dt * (2.0 + parts.speed * 2.35);
    const swing = Math.sin(parts.phase) * 0.58 * movingAmount;
    parts.legL.rotation.x = swing;
    parts.legR.rotation.x = -swing;
    parts.kneeL.rotation.x = Math.max(0, -Math.sin(parts.phase - 0.45)) * 0.72 * movingAmount;
    parts.kneeR.rotation.x = Math.max(0, Math.sin(parts.phase - 0.45)) * 0.72 * movingAmount;
    parts.armL.rotation.x = -swing * 0.78;
    parts.armR.rotation.x = swing * 0.78;
    parts.armL.rotation.z = -0.075 - movingAmount * 0.035;
    parts.armR.rotation.z = 0.075 + movingAmount * 0.035;
    parts.elbowL.rotation.x = -0.16 - movingAmount * (0.28 + Math.max(0, Math.sin(parts.phase)) * 0.22);
    parts.elbowR.rotation.x = -0.16 - movingAmount * (0.28 + Math.max(0, -Math.sin(parts.phase)) * 0.22);
    parts.body.position.y = Math.abs(Math.sin(parts.phase)) * 0.038 * movingAmount +
      Math.sin(t * 1.85 + parts.blinkOffset) * 0.006 * (1 - movingAmount);
    parts.body.rotation.x = movingAmount * 0.055;
    parts.body.rotation.z = Math.sin(parts.phase) * 0.018 * movingAmount;
    parts.body.rotation.y = Math.sin(parts.phase) * 0.035 * movingAmount;
    parts.head.rotation.y = Math.sin(t * 0.48 + parts.blinkOffset) * 0.07 * (1 - movingAmount);
    parts.head.rotation.x = Math.sin(parts.phase * 2) * 0.018 * movingAmount;
    if (parts.hairGroup) {
      parts.hairGroup.rotation.x = Math.sin(parts.phase * 2 - 0.5) * 0.018 * movingAmount;
    }
    const blinkCycle = (t + parts.blinkOffset) % 3.9;
    const eyeScale = blinkCycle < 0.11 ? 0.10 : 1;
    parts.eyes.forEach(function (eye) { eye.scale.y = eyeScale; });
  }

  function disposeAvatar(group) {
    if (!group) return;
    group.userData.disposed = true;
    const realistic = group.userData.realistic;
    if (realistic) {
      if (realistic.mixer) realistic.mixer.stopAllAction();
      if (!realistic.isClone && realistic.hero.dispose) {
        realistic.hero.dispose();
        if (group.userData.realisticKey) realisticCache.delete(group.userData.realisticKey);
      }
      group.userData.realistic = null;
    }
    group.traverse(function (child) {
      if (child.isMesh && child.userData.mergedAvatar && child.geometry) {
        child.geometry.dispose();
      }
      if (child.isSprite) {
        if (child.material.map) child.material.map.dispose();
        child.material.dispose();
      }
    });
    if (group.parent) group.parent.remove(group);
  }

  function buildLights() {
    const modernLights = Number(THREE.REVISION) >= 155;
    scene.add(new THREE.HemisphereLight(0xe0f2fe, 0x8a6a4a, modernLights ? 1.05 : 0.78));
    sunLight = new THREE.DirectionalLight(0xfff1cf, modernLights ? 2.25 : 1.35);
    sunLight.position.set(-10, 8.5, 2.5);
    sunLight.target.position.set(3.5, 0, -1);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.left = -11;
    sunLight.shadow.camera.right = 11;
    sunLight.shadow.camera.top = 10;
    sunLight.shadow.camera.bottom = -10;
    sunLight.shadow.camera.near = 1;
    sunLight.shadow.camera.far = 28;
    sunLight.shadow.bias = -0.00035;
    sunLight.shadow.normalBias = 0.025;
    scene.add(sunLight);
    scene.add(sunLight.target);
    ceilingLights = [];
    [-4.5, 0, 4.5].forEach(function (x) {
      const light = new THREE.PointLight(0xfff4d6, modernLights ? 16 : 0.42, 11, 1.65);
      light.position.set(x, ROOM.height - 0.38, 0);
      scene.add(light);
      ceilingLights.push(light);
    });
    const boardLight = new THREE.PointLight(0xdbeafe, modernLights ? 9 : 0.28, 8, 1.8);
    boardLight.position.set(0, 3.4, -3.4);
    scene.add(boardLight);
  }

  function buildArchitecture() {
    architecture = new THREE.Group();
    exterior = new THREE.Group();
    floorGroup = new THREE.Group();
    frontWallGroup = new THREE.Group();
    backWallGroup = new THREE.Group();
    leftWallGroup = new THREE.Group();
    rightWallGroup = new THREE.Group();
    ceilingGroup = new THREE.Group();
    world.add(exterior);
    world.add(floorGroup);
    world.add(architecture);
    architecture.add(frontWallGroup);
    architecture.add(backWallGroup);
    architecture.add(leftWallGroup);
    architecture.add(rightWallGroup);
    architecture.add(ceilingGroup);

    const floor = addMesh(floorGroup, geometry('plane', ROOM.width, ROOM.depth),
      material(0xffffff, 0.72, 0.01, { map: makeFloorTexture() }),
      0, 0, 0, { rotation: [-Math.PI / 2, 0, 0], cast: false });
    floor.receiveShadow = true;
    // Gramado ao redor da sala: quando a câmera sai (casa de boneca),
    // o fundo não vira um vazio azul embaixo do piso.
    exteriorGround = new THREE.Group();
    floorGroup.add(exteriorGround);
    const grass = addMesh(exteriorGround, geometry('plane', 70, 70),
      material(0x65a30d, 1, 0), 0, -0.035, 0,
      { rotation: [-Math.PI / 2, 0, 0], cast: false });
    grass.receiveShadow = false;
    const sidewalk = addMesh(exteriorGround, geometry('plane', ROOM.width + 2.4, ROOM.depth + 2.4),
      material(0xd6d3cb, 0.95, 0), 0, -0.018, 0,
      { rotation: [-Math.PI / 2, 0, 0], cast: false });
    sidewalk.receiveShadow = false;

    const rug = roundedSlab(floorGroup, 4.7, 8.4, 0.035, 0.28,
      material(0xffffff, 0.96, 0, { map: makeRugTexture() }), 0, 0.022, 0.55, { cast: false });
    rug.receiveShadow = true;

    const upperWall = material(0xffffff, 0.9, 0, { map: makeWallTexture(11, '#f4efe4') });
    const sideWall = material(0xffffff, 0.9, 0, { map: makeWallTexture(23, '#e8f1ed') });
    const lowerWall = material(0x0f766e, 0.82);
    const lowerSide = material(0x155e63, 0.84);
    const trim = material(0xf8fafc, 0.58);
    const darkTrim = material(0x334155, 0.7);

    box(frontWallGroup, ROOM.width, ROOM.height, 0.2, upperWall, 0, ROOM.height / 2, ROOM.front - 0.1, { cast: false });
    box(frontWallGroup, 10.6, 3.55, 0.08, material(0x123f3c, 0.86), 0, 2.35, ROOM.front + 0.035, { cast: false });
    box(frontWallGroup, ROOM.width, 1.02, 0.08, lowerWall, 0, 0.51, ROOM.front + 0.04, { cast: false });
    box(frontWallGroup, ROOM.width, 0.09, 0.11, trim, 0, 1.06, ROOM.front + 0.055, { cast: false });
    [-1, 1].forEach(function (side) {
      const wallGroup = side < 0 ? leftWallGroup : rightWallGroup;
      const x = side * (ROOM.width / 2 + 0.1);
      if (side < 0) {
        // Parede das janelas construída em segmentos, com aberturas de verdade
        // para enxergar a paisagem do lado de fora.
        box(wallGroup, 0.2, 1.64, ROOM.depth, sideWall, x, 0.82, 0, { cast: false });
        box(wallGroup, 0.2, ROOM.height - 3.92, ROOM.depth, sideWall, x, (ROOM.height + 3.92) / 2, 0, { cast: false });
        [[-5.8, -4.91], [-2.19, -1.36], [1.36, 2.19], [4.91, 5.8]].forEach(function (segment) {
          const length = segment[1] - segment[0];
          box(wallGroup, 0.2, 2.28, length, sideWall, x, 2.78, (segment[0] + segment[1]) / 2, { cast: false });
        });
      } else {
        box(wallGroup, 0.2, ROOM.height, ROOM.depth, sideWall, x, ROOM.height / 2, 0, { cast: false });
      }
      box(wallGroup, 0.08, 1.02, ROOM.depth, lowerSide, side * (ROOM.width / 2 - 0.04), 0.51, 0, { cast: false });
      box(wallGroup, 0.11, 0.09, ROOM.depth, trim, side * (ROOM.width / 2 - 0.055), 1.06, 0, { cast: false });
      box(wallGroup, 0.13, 0.18, ROOM.depth, darkTrim, side * (ROOM.width / 2 - 0.065), 0.09, 0, { cast: false });
    });
    box(backWallGroup, ROOM.width, ROOM.height, 0.2, upperWall, 0, ROOM.height / 2, ROOM.back + 0.1, { cast: false });
    box(backWallGroup, ROOM.width, 1.02, 0.08, lowerWall, 0, 0.51, ROOM.back - 0.04, { cast: false });
    box(backWallGroup, ROOM.width, 0.09, 0.11, trim, 0, 1.06, ROOM.back - 0.055, { cast: false });
    box(frontWallGroup, ROOM.width, 0.18, 0.13, darkTrim, 0, 0.09, ROOM.front + 0.065, { cast: false });
    box(backWallGroup, ROOM.width, 0.18, 0.13, darkTrim, 0, 0.09, ROOM.back - 0.065, { cast: false });

    const ceiling = box(ceilingGroup, ROOM.width, 0.16, ROOM.depth,
      material(0xffffff, 0.94, 0, { map: makeCeilingTexture() }),
      0, ROOM.height + 0.08, 0, { cast: false });
    ceiling.receiveShadow = false;
    [-4.8, 0, 4.8].forEach(function (z) {
      box(ceilingGroup, ROOM.width, 0.22, 0.28, material(0xd6d3cb, 0.82), 0, ROOM.height - 0.11, z, { cast: false });
    });
    const lampFrame = material(0x94a3b8, 0.42, 0.55);
    const lampGlow = material(0xfff7d6, 0.35, 0, { emissive: 0xffedb5, emissiveIntensity: 0.95 });
    [-4.5, 0, 4.5].forEach(function (x) {
      [-2.6, 2.2].forEach(function (z) {
        roundedSlab(ceilingGroup, 2.25, 0.72, 0.09, 0.12, lampFrame, x, ROOM.height - 0.08, z, { cast: false });
        roundedSlab(ceilingGroup, 2.05, 0.54, 0.045, 0.09, lampGlow, x, ROOM.height - 0.135, z, { cast: false });
      });
    });
    box(ceilingGroup, 1.7, 0.12, 0.72, material(0xe5e7eb, 0.65), -6.4, ROOM.height - 0.12, 4.55, { cast: false });
    for (let i = 0; i < 6; i++) {
      box(ceilingGroup, 1.45, 0.035, 0.055, material(0x9ca3af, 0.6), -6.4, ROOM.height - 0.19, 4.28 + i * 0.11, { cast: false });
    }

    buildWindows();
    buildBoardWall();
    buildWallDecor();
    buildDoor();
    buildProjector();
    buildDust();
  }

  function buildWindows() {
    const view = new THREE.Mesh(
      geometry('plane', 13.5, 5.2),
      new THREE.MeshBasicMaterial({ map: makeWindowViewTexture() })
    );
    view.position.set(ROOM.left - 1.45, 2.65, 0);
    view.rotation.y = Math.PI / 2;
    exterior.add(view);

    const frameMat = material(0xf8fafc, 0.45, 0.25);
    const glassMat = material(0xbfe8ff, 0.12, 0.05, {
      transparent: true,
      opacity: 0.20,
      side: THREE.DoubleSide
    });
    const blindMat = material(0xf1f5f9, 0.72);

    [-3.55, 0, 3.55].forEach(function (z, index) {
      const group = new THREE.Group();
      group.position.set(ROOM.left + 0.035, 2.78, z);
      leftWallGroup.add(group);
      const glass = addMesh(group, geometry('plane', 2.72, 2.28), glassMat, 0, 0, 0,
        { rotation: [0, Math.PI / 2, 0], cast: false, receive: false });
      glass.renderOrder = 2;
      box(group, 0.11, 0.13, 2.92, frameMat, 0.02, 1.20, 0, { cast: false });
      box(group, 0.16, 0.13, 3.02, frameMat, 0.06, -1.20, 0, { cast: false });
      box(group, 0.11, 2.52, 0.13, frameMat, 0.02, 0, -1.43, { cast: false });
      box(group, 0.11, 2.52, 0.13, frameMat, 0.02, 0, 1.43, { cast: false });
      box(group, 0.07, 2.28, 0.07, frameMat, 0.035, 0, 0, { cast: false });
      box(group, 0.07, 0.07, 2.72, frameMat, 0.035, 0.12, 0, { cast: false });
      const slats = 5 + index * 2;
      for (let i = 0; i < slats; i++) {
        box(group, 0.035, 0.075, 2.58, blindMat, 0.13, 1.08 - i * 0.105, 0,
          { rotation: [0, 0, 0.28], cast: false });
      }
      cylinder(group, 0.018, 0.018, 1.05, material(0xcbd5e1, 0.6), 0.16, 0.55, 1.24,
        { segments: 8, cast: false });
    });

    const sunPatchMat = new THREE.MeshBasicMaterial({
      color: 0xffedb5,
      transparent: true,
      opacity: 0.13,
      depthWrite: false
    });
    [-3.55, 0, 3.55].forEach(function (z) {
      const patch = new THREE.Mesh(geometry('plane', 4.8, 2.45), sunPatchMat);
      patch.rotation.x = -Math.PI / 2;
      patch.rotation.z = -0.16;
      patch.position.set(-4.9, 0.018, z + 0.35);
      patch.renderOrder = 1;
      floorGroup.add(patch);
    });
  }

  function buildBoardWall() {
    const boardCanvas = el('board');
    boardTexture = new THREE.CanvasTexture(boardCanvas);
    if ('colorSpace' in boardTexture) boardTexture.colorSpace = THREE.SRGBColorSpace; else boardTexture.encoding = THREE.sRGBEncoding;
    boardTexture.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;

    const frame = material(0x9a6a43, 0.58, 0.08);
    const aluminum = material(0xb6c2cc, 0.34, 0.65);
    roundedPanel(frontWallGroup, 7.55, 3.02, 0.13, 0.10, frame, 0, 2.58, ROOM.front + 0.13);
    roundedPanel(frontWallGroup, 7.28, 2.76, 0.07, 0.07, aluminum, 0, 2.58, ROOM.front + 0.19);
    const board = new THREE.Mesh(
      geometry('plane', 7.02, 2.52),
      new THREE.MeshBasicMaterial({ map: boardTexture })
    );
    board.position.set(0, 2.58, ROOM.front + 0.275);
    frontWallGroup.add(board);

    box(frontWallGroup, 7.35, 0.09, 0.30, frame, 0, 1.03, ROOM.front + 0.31);
    [-2.7, -2.45, 2.45].forEach(function (x, i) {
      cylinder(frontWallGroup, 0.025, 0.025, 0.34,
        material([0xffffff, 0xfde68a, 0x93c5fd][i], 0.65),
        x, 1.105, ROOM.front + 0.34,
        { rotation: [0, 0, Math.PI / 2], segments: 10 });
    });
    roundedSlab(frontWallGroup, 0.48, 0.20, 0.09, 0.035, material(0x7c4a21, 0.7),
      1.55, 1.12, ROOM.front + 0.33);
    box(frontWallGroup, 0.44, 0.045, 0.16, material(0x334155, 0.9), 1.55, 1.055, ROOM.front + 0.33);

    const signTexture = canvasTexture(1024, 128, function (ctx, w, h) {
      ctx.fillStyle = '#0f766e';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 58px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('ADS  •  SALA DA TURMA', w / 2, h / 2 + 2);
    });
    const sign = new THREE.Mesh(
      geometry('plane', 4.6, 0.46),
      new THREE.MeshBasicMaterial({ map: signTexture })
    );
    sign.position.set(0, 4.40, ROOM.front + 0.09);
    frontWallGroup.add(sign);

    buildClock(6.25, 3.55, ROOM.front + 0.10);
    buildPoster('ads', -6.25, 2.72, ROOM.front + 0.09, 0, 1.45, 1.82, frontWallGroup);
  }

  function buildClock(x, y, z) {
    const group = new THREE.Group();
    group.userData.dynamic = true;
    group.position.set(x, y, z);
    frontWallGroup.add(group);
    cylinder(group, 0.48, 0.48, 0.09, material(0x1f2937, 0.5), 0, 0, 0,
      { rotation: [Math.PI / 2, 0, 0], segments: 36 });
    cylinder(group, 0.43, 0.43, 0.035, material(0xffffff, 0.55), 0, 0, 0.045,
      { rotation: [Math.PI / 2, 0, 0], segments: 36 });
    for (let i = 0; i < 12; i++) {
      const angle = i * Math.PI / 6;
      box(group, i % 3 === 0 ? 0.045 : 0.025, i % 3 === 0 ? 0.11 : 0.07, 0.018,
        material(0x334155, 0.6),
        Math.sin(angle) * 0.345, Math.cos(angle) * 0.345, 0.075,
        { rotation: [0, 0, -angle], cast: false });
    }
    function hand(length, width, color, zPos) {
      const pivot = new THREE.Group();
      pivot.position.z = zPos;
      group.add(pivot);
      box(pivot, width, length, 0.018, material(color, 0.5), 0, length / 2 - 0.035, 0, { cast: false });
      return pivot;
    }
    clockHands = {
      hour: hand(0.23, 0.045, 0x1f2937, 0.085),
      minute: hand(0.34, 0.032, 0x1f2937, 0.095),
      second: hand(0.38, 0.014, 0xdc2626, 0.105)
    };
    sphere(group, 0.045, material(0xdc2626, 0.5), 0, 0, 0.115, { cast: false });
  }

  function buildPoster(kind, x, y, z, rotationY, w, h, parent) {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.rotation.y = rotationY || 0;
    (parent || architecture).add(group);
    roundedPanel(group, w + 0.10, h + 0.10, 0.045, 0.035, material(0xf8fafc, 0.55), 0, 0, -0.015);
    const poster = new THREE.Mesh(
      geometry('plane', w, h),
      new THREE.MeshBasicMaterial({ map: makePosterTexture(kind) })
    );
    poster.position.z = 0.018;
    group.add(poster);
    return group;
  }

  function buildWallDecor() {
    const panelColors = [0x0f766e, 0x2563eb, 0x7c3aed, 0xdb2777, 0xd97706, 0x0891b2];
    panelColors.forEach(function (color, i) {
      roundedPanel(rightWallGroup, 0.92, 1.55, 0.09, 0.08, material(color, 0.92),
        ROOM.right - 0.07, 3.25, -4.35 + i * 1.08,
        { rotation: [0, -Math.PI / 2, 0] });
    });
    buildPoster('dados', ROOM.right - 0.075, 2.45, 2.35, -Math.PI / 2, 1.35, 1.68, rightWallGroup);
    buildPoster('rede', ROOM.right - 0.075, 2.45, 4.25, -Math.PI / 2, 1.35, 1.68, rightWallGroup);
    buildPoster('algoritmo', -4.7, 2.65, ROOM.back - 0.075, Math.PI, 1.35, 1.68, backWallGroup);

    const agenda = new THREE.Mesh(
      geometry('plane', 1.35, 1.68),
      new THREE.MeshBasicMaterial({ map: makeAgendaTexture() })
    );
    agenda.position.set(-6.35, 2.62, ROOM.back - 0.075);
    agenda.rotation.y = Math.PI;
    backWallGroup.add(agenda);
    roundedPanel(backWallGroup, 1.45, 1.78, 0.045, 0.035, material(0xf8fafc, 0.55),
      -6.35, 2.62, ROOM.back - 0.045, { rotation: [0, Math.PI, 0] });

    const boardGroup = new THREE.Group();
    boardGroup.position.set(4.9, 2.55, ROOM.back - 0.08);
    boardGroup.rotation.y = Math.PI;
    backWallGroup.add(boardGroup);
    roundedPanel(boardGroup, 2.5, 1.55, 0.07, 0.05, material(0xb08968, 0.9), 0, 0, 0);
    const random = seededRandom(123);
    for (let i = 0; i < 10; i++) {
      const paper = box(boardGroup, 0.42, 0.52, 0.018,
        material([0xffffff, 0xfef3c7, 0xdbeafe, 0xdcfce7, 0xfae8ff][i % 5], 0.85),
        -0.92 + (i % 5) * 0.46, 0.36 - Math.floor(i / 5) * 0.72, 0.055,
        { rotation: [0, 0, (random() - 0.5) * 0.14], cast: false });
      paper.receiveShadow = false;
      sphere(boardGroup, 0.028, material(0xdc2626, 0.45),
        paper.position.x, paper.position.y + 0.21, 0.075, { cast: false });
    }
  }

  function buildDoor() {
    const group = new THREE.Group();
    group.position.set(6.65, 0, ROOM.back - 0.07);
    group.rotation.y = Math.PI;
    backWallGroup.add(group);
    roundedPanel(group, 1.18, 2.72, 0.12, 0.05, material(0x8a5a33, 0.68), 0, 1.36, 0);
    roundedPanel(group, 0.92, 2.42, 0.045, 0.04, material(0xa06a3b, 0.72), 0, 1.34, 0.075);
    roundedPanel(group, 0.48, 0.82, 0.035, 0.05,
      material(0xbfe8ff, 0.18, 0.05, { transparent: true, opacity: 0.72 }),
      0, 1.92, 0.11);
    box(group, 0.05, 0.82, 0.025, material(0x7c4a21, 0.65), 0, 1.92, 0.135);
    box(group, 0.48, 0.05, 0.025, material(0x7c4a21, 0.65), 0, 1.92, 0.135);
    sphere(group, 0.065, material(0xd6b25e, 0.3, 0.75), -0.42, 1.28, 0.14);
    box(group, 0.24, 0.045, 0.045, material(0xd6b25e, 0.3, 0.75), -0.32, 1.28, 0.14);
    const exitTexture = canvasTexture(256, 96, function (ctx, w, h) {
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 48px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SAÍDA →', w / 2, h / 2);
    });
    const exit = new THREE.Mesh(
      geometry('plane', 0.82, 0.31),
      new THREE.MeshBasicMaterial({ map: exitTexture })
    );
    exit.position.set(0, 2.95, 0.08);
    group.add(exit);
  }

  function buildProjector() {
    const group = new THREE.Group();
    group.userData.dynamic = true;
    group.position.set(0, ROOM.height - 0.48, -2.15);
    ceilingGroup.add(group);
    cylinder(group, 0.035, 0.035, 0.48, material(0x64748b, 0.45, 0.6), 0, 0.28, 0, { segments: 12 });
    roundedSlab(group, 0.62, 0.48, 0.20, 0.07, material(0xe5e7eb, 0.48), 0, 0, 0);
    box(group, 0.42, 0.035, 0.30, material(0x94a3b8, 0.55), 0, 0.115, 0);
    cylinder(group, 0.105, 0.125, 0.13, material(0x1f2937, 0.42), 0, -0.015, -0.29,
      { rotation: [Math.PI / 2, 0, 0], segments: 24 });
    projectorLens = sphere(group, 0.075,
      material(0xbae6fd, 0.16, 0, { emissive: 0x7dd3fc, emissiveIntensity: 0.85 }),
      0, -0.015, -0.365, { scale: [1, 1, 0.35], cast: false });
    sphere(group, 0.025, material(0x22c55e, 0.35, 0, { emissive: 0x22c55e, emissiveIntensity: 0.8 }),
      0.22, 0.055, -0.245, { cast: false });
  }

  function buildDust() {
    const count = 260;
    const positions = new Float32Array(count * 3);
    const random = seededRandom(2026);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = -7.4 + random() * 9.5;
      positions[i * 3 + 1] = 0.35 + random() * 3.7;
      positions[i * 3 + 2] = -5 + random() * 10;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    dust = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xfff7cc,
      size: 0.035,
      map: makeSoftCircleTexture(),
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    }));
    effects.add(dust);
  }

  function buildBook(parent, x, y, z, color, rotationY, scale) {
    const s = scale || 1;
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.rotation.y = rotationY || 0;
    parent.add(group);
    roundedSlab(group, 0.34 * s, 0.46 * s, 0.045 * s, 0.025, material(color, 0.72), 0, 0, 0);
    box(group, 0.305 * s, 0.032 * s, 0.425 * s, material(0xfffaf0, 0.9), 0.012 * s, 0.004, 0);
    box(group, 0.20 * s, 0.012 * s, 0.055 * s, material(0xffffff, 0.65), 0, 0.031 * s, -0.11 * s, { cast: false });
    return group;
  }

  function buildLaptop(parent, x, y, z, rotationY, seed) {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.rotation.y = rotationY || 0;
    parent.add(group);
    roundedSlab(group, 0.58, 0.40, 0.035, 0.035, material(0x334155, 0.42, 0.35), 0, 0.02, 0);
    box(group, 0.48, 0.012, 0.25, material(0x111827, 0.55), 0, 0.043, -0.025, { cast: false });
    roundedSlab(group, 0.20, 0.11, 0.012, 0.025, material(0x64748b, 0.5), 0, 0.045, 0.13, { cast: false });
    const screenGroup = new THREE.Group();
    screenGroup.position.set(0, 0.04, -0.19);
    screenGroup.rotation.x = -0.24;
    group.add(screenGroup);
    roundedPanel(screenGroup, 0.60, 0.40, 0.035, 0.035, material(0x1f2937, 0.42, 0.3), 0, 0.20, 0);
    const screen = new THREE.Mesh(
      geometry('plane', 0.54, 0.34),
      new THREE.MeshBasicMaterial({ map: makeScreenTexture(seed) })
    );
    screen.position.set(0, 0.20, 0.022);
    screenGroup.add(screen);
    return group;
  }

  function buildMug(parent, x, y, z, color) {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    parent.add(group);
    cylinder(group, 0.075, 0.065, 0.16, material(color, 0.5), 0, 0.08, 0, { segments: 20 });
    cylinder(group, 0.064, 0.064, 0.012, material(0x3b2314, 0.35), 0, 0.158, 0, { segments: 20, cast: false });
    addMesh(group, geometry('torus', 0.055, 0.014, 8, 20, Math.PI),
      material(color, 0.5), 0.085, 0.085, 0, { rotation: [0, 0, -Math.PI / 2] });
    return group;
  }

  function buildChair(x, z, color, rotationY) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = rotationY || 0;
    furniture.add(group);
    const shellMat = material(color, 0.58);
    const metal = material(0x64748b, 0.38, 0.65);
    roundedSlab(group, 0.62, 0.58, 0.09, 0.11, shellMat, 0, 0.50, 0);
    const back = roundedPanel(group, 0.60, 0.68, 0.08, 0.13, shellMat, 0, 0.94, 0.30);
    back.rotation.x = 0.10;
    box(group, 0.42, 0.07, 0.035, material(0xffffff, 0.55), 0, 1.12, 0.355,
      { rotation: [0.10, 0, 0], cast: false });
    [[-0.25, -0.22], [0.25, -0.22], [-0.25, 0.22], [0.25, 0.22]].forEach(function (offset) {
      cylinder(group, 0.028, 0.028, 0.50, metal, offset[0], 0.25, offset[1],
        { rotation: [offset[1] > 0 ? 0.08 : -0.08, 0, offset[0] > 0 ? -0.06 : 0.06], segments: 10 });
      sphere(group, 0.04, material(0x1f2937, 0.7), offset[0] * 1.08, 0.035, offset[1] * 1.12);
    });
    return group;
  }

  function buildStudentDesk(x, z, index) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    furniture.add(group);
    const wood = material(index % 2 ? 0xb47a45 : 0xa96f3e, 0.62);
    const edge = material(0x7c4a21, 0.68);
    const metal = material(0x475569, 0.38, 0.62);
    roundedSlab(group, 1.78, 0.98, 0.09, 0.09, wood, 0, 0.79, 0);
    box(group, 1.62, 0.055, 0.82, edge, 0, 0.725, 0);
    box(group, 1.48, 0.34, 0.055, material(0xe7dcc8, 0.78), 0, 0.50, -0.39);
    [[-0.78, -0.38], [0.78, -0.38], [-0.78, 0.38], [0.78, 0.38]].forEach(function (offset) {
      cylinder(group, 0.04, 0.04, 0.75, metal, offset[0], 0.375, offset[1], { segments: 12 });
      cylinder(group, 0.075, 0.085, 0.035, material(0x1f2937, 0.7), offset[0], 0.025, offset[1], { segments: 14 });
    });
    box(group, 1.56, 0.045, 0.045, metal, 0, 0.16, -0.38);
    box(group, 1.56, 0.045, 0.045, metal, 0, 0.16, 0.38);

    const random = seededRandom(500 + index * 17);
    if (index % 3 !== 1) {
      buildLaptop(group, -0.28 + random() * 0.18, 0.84, -0.04, (random() - 0.5) * 0.18, 900 + index);
    } else {
      buildBook(group, -0.38, 0.865, 0.02, [0x2563eb, 0xdb2777, 0x0f766e][index % 3], -0.16);
      buildBook(group, -0.34, 0.91, 0.03, [0xd97706, 0x7c3aed, 0x0891b2][index % 3], 0.10, 0.9);
    }
    if (index % 2 === 0) {
      buildBook(group, 0.48, 0.862, 0.12, [0xdc2626, 0x16a34a, 0x7c3aed, 0x2563eb][index % 4], 0.22, 0.92);
    } else {
      roundedSlab(group, 0.44, 0.58, 0.025, 0.025, material(0xffffff, 0.9), 0.48, 0.85, 0.08,
        { rotation: [0, -0.12, 0] });
      for (let i = 0; i < 5; i++) {
        box(group, 0.34, 0.006, 0.018, material(0x93c5fd, 0.8), 0.48, 0.866, -0.08 + i * 0.085,
          { rotation: [0, -0.12, 0], cast: false });
      }
    }
    if (index % 4 === 0) buildMug(group, 0.72, 0.84, -0.28, [0x0f766e, 0xdb2777, 0x2563eb][index % 3]);
    cylinder(group, 0.018, 0.018, 0.34, material(0xfacc15, 0.6), 0.18, 0.855, 0.34,
      { rotation: [Math.PI / 2, 0, 0.5], segments: 8, cast: false });

    const chairColors = [0x0f766e, 0x2563eb, 0xdb2777, 0xd97706, 0x7c3aed, 0x0891b2];
    buildChair(x, z + 0.86, chairColors[index % chairColors.length], (random() - 0.5) * 0.08);
    addObstacle(x, z + 0.25, 1.86, 1.42);
  }

  function buildPlant(x, z, scale) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.scale.setScalar(scale || 1);
    furniture.add(group);
    cylinder(group, 0.38, 0.29, 0.58, material(0xb45309, 0.78), 0, 0.29, 0, { segments: 24 });
    cylinder(group, 0.41, 0.41, 0.10, material(0x92400e, 0.78), 0, 0.57, 0, { segments: 24 });
    cylinder(group, 0.34, 0.34, 0.035, material(0x3f2a1d, 0.95), 0, 0.625, 0, { segments: 24 });
    cylinder(group, 0.045, 0.065, 0.85, material(0x5b3a24, 0.9), 0, 1.0, 0, { segments: 12 });
    const leafColors = [0x15803d, 0x16a34a, 0x22c55e, 0x166534];
    const random = seededRandom(Math.round((x + 10) * 100 + z * 10));
    for (let i = 0; i < 18; i++) {
      const angle = random() * Math.PI * 2;
      const radius = 0.18 + random() * 0.48;
      const leaf = sphere(group, [0.24, 0.32, 0.40][i % 3],
        material(leafColors[i % leafColors.length], 0.9),
        Math.cos(angle) * radius,
        1.38 + random() * 0.72,
        Math.sin(angle) * radius,
        { scale: [1.25, 0.48, 0.72], widthSeg: 16, heightSeg: 10 });
      leaf.rotation.set(random() * 0.8 - 0.4, angle, random() * 0.8 - 0.4);
    }
    addObstacle(x, z, 0.82 * (scale || 1), 0.82 * (scale || 1));
    return group;
  }

  function buildBookshelf() {
    const group = new THREE.Group();
    group.position.set(ROOM.right - 0.34, 0, -1.15);
    group.rotation.y = -Math.PI / 2;
    furniture.add(group);
    const wood = material(0x7c4a21, 0.72);
    const woodLight = material(0x9a6535, 0.7);
    box(group, 3.5, 2.65, 0.10, wood, 0, 1.325, -0.24);
    box(group, 0.12, 2.65, 0.56, wood, -1.72, 1.325, 0);
    box(group, 0.12, 2.65, 0.56, wood, 1.72, 1.325, 0);
    box(group, 3.56, 0.14, 0.62, woodLight, 0, 2.68, 0);
    box(group, 3.56, 0.18, 0.62, woodLight, 0, 0.09, 0);
    [0.72, 1.36, 2.0].forEach(function (y) {
      box(group, 3.32, 0.09, 0.52, woodLight, 0, y, 0);
    });
    const colors = [0xdc2626, 0x2563eb, 0x16a34a, 0xd97706, 0x7c3aed, 0xdb2777, 0x0891b2, 0x0f766e];
    const random = seededRandom(777);
    [0.18, 0.82, 1.46, 2.10].forEach(function (baseY, shelf) {
      let x = -1.52;
      while (x < 1.38) {
        if (random() < 0.13) {
          x += 0.28;
          continue;
        }
        const w = [0.11, 0.14, 0.17, 0.20][Math.floor(random() * 4)];
        const h = [0.38, 0.44, 0.50][Math.floor(random() * 3)];
        const book = box(group, w, h, 0.34, material(colors[Math.floor(random() * colors.length)], 0.76),
          x + w / 2, baseY + h / 2, 0.02,
          { rotation: [0, 0, random() < 0.08 ? 0.10 : 0] });
        box(group, w * 0.72, 0.035, 0.012, material(0xffffff, 0.65),
          book.position.x, baseY + h - 0.09, 0.20, { cast: false });
        x += w + 0.025;
      }
      if (shelf === 1) {
        roundedSlab(group, 0.52, 0.38, 0.30, 0.04, material(0x0f766e, 0.75), 1.22, baseY + 0.15, 0.02);
      }
    });
    addObstacle(ROOM.right - 0.34, -1.15, 0.72, 3.65);
  }

  function buildTeacherArea() {
    const group = new THREE.Group();
    group.position.set(0, 0, -4.28);
    furniture.add(group);
    const wood = material(0x7c4a21, 0.64);
    const woodLight = material(0xa96f3e, 0.62);
    roundedSlab(group, 3.05, 1.08, 0.11, 0.09, woodLight, 0, 0.84, 0);
    box(group, 2.78, 0.72, 0.88, wood, 0, 0.43, 0);
    [-0.88, 0.88].forEach(function (x) {
      roundedPanel(group, 1.08, 0.48, 0.045, 0.04, material(0x8a5a33, 0.7), x, 0.45, 0.465);
      box(group, 0.34, 0.035, 0.035, material(0xd6b25e, 0.35, 0.7), x, 0.45, 0.50);
    });
    box(group, 0.72, 0.045, 0.24, material(0x1f2937, 0.55), -0.25, 0.925, 0.28);
    buildLaptop(group, 0.72, 0.90, 0.08, Math.PI, 4242);
    buildBook(group, -1.08, 0.925, 0.10, 0x0f766e, 0.18, 1.05);
    buildBook(group, -1.04, 0.975, 0.11, 0x7c3aed, -0.08, 0.95);
    buildMug(group, 1.28, 0.90, 0.28, 0xdb2777);
    cylinder(group, 0.16, 0.13, 0.24, material(0x2563eb, 0.6), -0.78, 1.02, -0.28, { segments: 18 });
    [-0.08, 0, 0.08].forEach(function (offset, i) {
      cylinder(group, 0.016, 0.016, 0.42, material([0xdc2626, 0xfacc15, 0x16a34a][i], 0.6),
        -0.78 + offset, 1.24, -0.28, { rotation: [offset * 1.6, 0, offset * 1.8], segments: 8 });
    });
    buildChair(0, -5.05, 0x1f2937, Math.PI);
    addObstacle(0, -4.28, 3.15, 1.22);

    const podium = new THREE.Group();
    podium.position.set(-4.55, 0, -4.25);
    podium.rotation.y = 0.18;
    furniture.add(podium);
    roundedSlab(podium, 0.92, 0.72, 0.09, 0.06, woodLight, 0, 1.18, 0, { rotation: [0.16, 0, 0] });
    box(podium, 0.68, 1.12, 0.52, wood, 0, 0.58, 0);
    roundedPanel(podium, 0.48, 0.68, 0.04, 0.04, material(0x0f766e, 0.72), 0, 0.66, 0.285);
    buildBook(podium, 0, 1.25, 0.02, 0x2563eb, 0, 0.9);
    addObstacle(-4.55, -4.25, 0.98, 0.82);

    const globeStand = new THREE.Group();
    globeStand.userData.dynamic = true;
    globeStand.position.set(4.65, 0, -4.35);
    furniture.add(globeStand);
    cylinder(globeStand, 0.34, 0.42, 0.10, wood, 0, 0.05, 0, { segments: 24 });
    cylinder(globeStand, 0.045, 0.045, 0.82, material(0x64748b, 0.4, 0.6), 0, 0.50, 0, { segments: 12 });
    const globeTexture = canvasTexture(512, 256, function (ctx, w, h) {
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#22c55e';
      const random = seededRandom(31);
      for (let i = 0; i < 26; i++) {
        ctx.beginPath();
        ctx.ellipse(random() * w, 35 + random() * (h - 70), 24 + random() * 58, 14 + random() * 34,
          random() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    const globe = sphere(globeStand, 0.43, material(0xffffff, 0.55, 0, { map: globeTexture }),
      0, 1.22, 0, { widthSeg: 32, heightSeg: 22 });
    globe.rotation.z = 0.41;
    furniture.userData.globe = globe;
    addObstacle(4.65, -4.35, 0.9, 0.9);
  }

  function buildFurniture() {
    furniture = new THREE.Group();
    world.add(furniture);
    obstacles = [];
    const columns = [-5.75, -2.95, 2.95, 5.75];
    const rows = [-2.55, -0.20, 2.15];
    let index = 0;
    rows.forEach(function (z) {
      columns.forEach(function (x) {
        buildStudentDesk(x, z, index++);
      });
    });
    buildTeacherArea();
    buildBookshelf();
    buildPlant(-7.05, -4.85, 1.08);
    buildPlant(7.05, 4.85, 0.95);
    buildPlant(-7.05, 4.85, 0.88);

    const cabinet = new THREE.Group();
    cabinet.position.set(-7.35, 0, -1.2);
    cabinet.rotation.y = Math.PI / 2;
    furniture.add(cabinet);
    roundedSlab(cabinet, 3.1, 0.72, 0.09, 0.05, material(0xa96f3e, 0.65), 0, 1.02, 0);
    box(cabinet, 2.95, 0.92, 0.62, material(0xe7dcc8, 0.8), 0, 0.52, 0);
    [-0.95, 0, 0.95].forEach(function (x, i) {
      roundedPanel(cabinet, 0.78, 0.62, 0.04, 0.035,
        material([0xccfbf1, 0xdbeafe, 0xfae8ff][i], 0.78), x, 0.52, 0.335);
      sphere(cabinet, 0.035, material(0x475569, 0.45, 0.5), x + 0.28, 0.52, 0.37);
    });
    [-1.05, -0.35, 0.42, 1.08].forEach(function (x, i) {
      roundedSlab(cabinet, 0.52, 0.42, 0.30, 0.035,
        material([0x0f766e, 0x2563eb, 0xd97706, 0xdb2777][i], 0.76), x, 1.22, 0);
    });
    addObstacle(-7.35, -1.2, 0.82, 3.25);

    [[-3.6, 4.65, 0x7c3aed], [-2.45, 4.75, 0xdb2777], [3.15, 4.7, 0x0891b2]].forEach(function (item) {
      const pouf = cylinder(furniture, 0.48, 0.55, 0.42, material(item[2], 0.9),
        item[0], 0.21, item[1], { segments: 28 });
      pouf.scale.z = 0.88;
      cylinder(furniture, 0.40, 0.44, 0.07, material(0xffffff, 0.85), item[0], 0.45, item[1],
        { segments: 28 });
      addObstacle(item[0], item[1], 1.02, 0.92);
    });
  }

  function buildPreview() {
    previewGroup = new THREE.Group();
    avatarsGroup.add(previewGroup);
    const mine = pendingPreviewAvatar || {};
    const samples = [
      {
        name: mine.name || 'Você',
        color: mine.color || '#0f766e',
        avatar: mine.avatar,
        x: 0, z: 3.85, rot: -0.18
      },
      {
        name: 'Colega', color: '#2563eb', x: -1.25, z: 0.55, rot: Math.PI * 0.92,
        avatar: {
          skinTone: '#7c4a2d', faceShape: 'round', eyeColor: '#2b1a12', bodyBase: 'male',
          hairStyle: 'curly', hairColor: '#17110d', glasses: 'round',
          bodyType: 'athletic', height: 1.04, outfit: 'jacket', shirtColor: '#2563eb',
          pantsStyle: 'jeans', pantsColor: '#111827', shoeStyle: 'sneakers',
          shoeColor: '#f8fafc', accessory: 'headphones', accessoryColor: '#111827'
        }
      },
      {
        name: 'Colega', color: '#db2777', x: 1.35, z: -1.55, rot: Math.PI * 1.08,
        avatar: {
          skinTone: '#f2c49b', faceShape: 'oval', eyeColor: '#15803d', bodyBase: 'female',
          hairStyle: 'long', hairColor: '#6b3f22', glasses: 'none',
          bodyType: 'slim', height: 0.97, outfit: 'sweater', shirtColor: '#db2777',
          pantsStyle: 'jogger', pantsColor: '#334155', shoeStyle: 'slipons',
          shoeColor: '#f8fafc', accessory: 'earrings', accessoryColor: '#d6b25e',
          freckles: true
        }
      }
    ];
    previewAvatars = samples.map(function (sample) {
      const avatar = makeAvatar(sample.name, sample.color, sample.avatar);
      avatar.position.set(sample.x, 0, sample.z);
      avatar.rotation.y = sample.rot;
      avatar.userData.previewBase = { x: sample.x, z: sample.z, rot: sample.rot };
      previewGroup.add(avatar);
      return avatar;
    });
  }

  function updatePreviewAvatar(name, color, avatarConfig) {
    pendingPreviewAvatar = { name: name, color: color, avatar: normalizeAvatarConfig(avatarConfig, color) };
    if (!started || !previewGroup || !previewAvatars.length) return;
    const old = previewAvatars[0];
    const base = old.userData.previewBase || { x: 0, z: 3.85, rot: -0.18 };
    const replacement = makeAvatar(name, color, pendingPreviewAvatar.avatar);
    replacement.position.copy(old.position);
    replacement.rotation.copy(old.rotation);
    replacement.userData.previewBase = base;
    previewGroup.add(replacement);
    previewAvatars[0] = replacement;
    disposeAvatar(old);
  }

  function isDynamicObject(object) {
    let current = object;
    while (current) {
      if (current.userData && current.userData.dynamic) return true;
      current = current.parent;
    }
    return false;
  }

  // Mesas, cadeiras, livros e detalhes repetidos viram poucos desenhos
  // instanciados, em vez de centenas de objetos separados para a GPU.
  function batchStaticGroup(group) {
    if (!group || !THREE.InstancedMesh || !THREE.Matrix4) return;
    group.updateMatrixWorld(true);
    const inverse = new THREE.Matrix4().copy(group.matrixWorld).invert();
    const buckets = new Map();
    const meshes = [];
    group.traverse(function (child) {
      if (child.isMesh && !isDynamicObject(child) &&
          !(child.material && child.material.transparent)) {
        meshes.push(child);
      }
    });
    meshes.forEach(function (mesh) {
      const key = [mesh.geometry.uuid, mesh.material.uuid,
        mesh.castShadow, mesh.receiveShadow].join('|');
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(mesh);
    });
    buckets.forEach(function (bucket) {
      if (bucket.length < 3) return;
      const first = bucket[0];
      const instanced = new THREE.InstancedMesh(first.geometry, first.material, bucket.length);
      instanced.castShadow = first.castShadow;
      instanced.receiveShadow = first.receiveShadow;
      instanced.frustumCulled = false;
      bucket.forEach(function (mesh, index) {
        const matrix = new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld);
        instanced.setMatrixAt(index, matrix);
        if (mesh.parent) mesh.parent.remove(mesh);
      });
      instanced.instanceMatrix.needsUpdate = true;
      group.add(instanced);
    });
  }

  function buildRoom() {
    buildArchitecture();
    buildFurniture();
    buildPreview();
    batchStaticGroup(frontWallGroup);
    batchStaticGroup(backWallGroup);
    batchStaticGroup(leftWallGroup);
    batchStaticGroup(rightWallGroup);
    batchStaticGroup(ceilingGroup);
    batchStaticGroup(furniture);
    batchStaticGroup(floorGroup);
    batchStaticGroup(exterior);
  }

  function resize() {
    if (!renderer || !stage || !camera) return;
    const w = Math.max(320, stage.clientWidth || 960);
    const h = Math.max(260, stage.clientHeight || 600);
    renderer.setPixelRatio(dynamicPixelRatio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = camera.aspect < 0.85 ? 64 : camera.aspect < 1.25 ? 59 : 54;
    camera.updateProjectionMatrix();
  }

  function isTyping() {
    const active = document.activeElement;
    return active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT');
  }

  function setCameraMode(mode) {
    cameraMode = mode;
    document.querySelectorAll('[data-camera-view]').forEach(function (button) {
      button.classList.toggle('active', button.dataset.cameraView === mode);
    });
  }

  function applyQuality(index, announce) {
    qualityIndex = clamp(index, 0, QUALITY_LEVELS.length - 1);
    const quality = QUALITY_LEVELS[qualityIndex];
    dynamicPixelRatio = Math.min(window.devicePixelRatio || 1, quality.pixelRatio);
    if (renderer) {
      renderer.shadowMap.enabled = quality.shadow > 0;
      if (sunLight) {
        sunLight.castShadow = quality.shadow > 0;
        if (quality.shadow > 0 &&
            (sunLight.shadow.mapSize.x !== quality.shadow || sunLight.shadow.mapSize.y !== quality.shadow)) {
          sunLight.shadow.mapSize.set(quality.shadow, quality.shadow);
          if (sunLight.shadow.map) {
            sunLight.shadow.map.dispose();
            sunLight.shadow.map = null;
          }
        }
      }
      if (dust) dust.visible = quality.particles;
      scene.traverse(function (child) {
        if (child.material) child.material.needsUpdate = true;
      });
      resize();
    }
    const button = el('btnQuality3d');
    if (button) button.textContent = quality.label;
    if (announce) {
      const hint = el('arHint');
      if (hint) hint.textContent = quality.label + '. ' +
        (quality.id === 'leve'
          ? 'Sombras desligadas para rodar melhor em aparelhos mais simples.'
          : 'Sombras e detalhes ajustados para este aparelho.');
    }
  }

  function bindControls() {
    window.addEventListener('keydown', function (event) {
      if (isTyping()) return;
      const key = event.key.toLowerCase();
      keys[key] = true;
      if (key === 'shift') keys.shift = true;
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key) &&
          el('tab-sala') && el('tab-sala').classList.contains('active')) {
        event.preventDefault();
      }
      if (key === '1') setCameraMode('follow');
      if (key === '2') setCameraMode('overview');
      if (key === '3') setCameraMode('board');
    });
    window.addEventListener('keyup', function (event) {
      const key = event.key.toLowerCase();
      keys[key] = false;
      if (key === 'shift') keys.shift = false;
    });
    window.addEventListener('blur', function () {
      keys = {};
      joystick.x = 0;
      joystick.y = 0;
    });

    document.querySelectorAll('[data-move]').forEach(function (button) {
      const dir = button.dataset.move;
      const on = function (event) { event.preventDefault(); keys['touch-' + dir] = true; };
      const off = function () { keys['touch-' + dir] = false; };
      button.addEventListener('pointerdown', on);
      button.addEventListener('pointerup', off);
      button.addEventListener('pointerleave', off);
      button.addEventListener('pointercancel', off);
    });

    const joystickBase = el('joystick3d');
    const joystickKnob = el('joystickKnob3d');
    if (joystickBase && joystickKnob) {
      let joystickPointer = null;
      function updateJoystick(event) {
        const rect = joystickBase.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        let dx = (event.clientX - cx) / (rect.width / 2);
        let dy = (event.clientY - cy) / (rect.height / 2);
        const length = Math.hypot(dx, dy);
        if (length > 1) {
          dx /= length;
          dy /= length;
        }
        joystick.x = Math.abs(dx) < 0.08 ? 0 : dx;
        joystick.y = Math.abs(dy) < 0.08 ? 0 : dy;
        joystickKnob.style.transform = 'translate(calc(-50% + ' + (dx * 34) + 'px), calc(-50% + ' + (dy * 34) + 'px))';
      }
      function resetJoystick() {
        joystickPointer = null;
        joystick.active = false;
        joystick.x = 0;
        joystick.y = 0;
        joystickKnob.style.transform = 'translate(-50%, -50%)';
        joystickBase.classList.remove('active');
      }
      joystickBase.addEventListener('pointerdown', function (event) {
        event.preventDefault();
        joystickPointer = event.pointerId;
        joystick.active = true;
        joystickBase.classList.add('active');
        joystickBase.setPointerCapture(event.pointerId);
        updateJoystick(event);
      });
      joystickBase.addEventListener('pointermove', function (event) {
        if (event.pointerId === joystickPointer) updateJoystick(event);
      });
      ['pointerup', 'pointercancel'].forEach(function (eventName) {
        joystickBase.addEventListener(eventName, function (event) {
          if (event.pointerId === joystickPointer) resetJoystick();
        });
      });
    }

    const pointers = new Map();
    let lastPinchDistance = 0;
    stage.addEventListener('pointerdown', function (event) {
      if (event.target.closest('button, #joystick3d, .stage-hud')) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      stage.setPointerCapture(event.pointerId);
    });
    stage.addEventListener('pointermove', function (event) {
      if (!pointers.has(event.pointerId)) return;
      const previous = pointers.get(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) {
        yaw -= (event.clientX - previous.x) * 0.0065;
        pitch = clamp(pitch + (event.clientY - previous.y) * 0.0045, 0.10, 1.08);
        if (cameraMode !== 'follow' && localAvatar) setCameraMode('follow');
      } else if (pointers.size === 2) {
        const points = Array.from(pointers.values());
        const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
        if (lastPinchDistance > 0) {
          camDist = clamp(camDist * lastPinchDistance / Math.max(1, distance), 3.1, 9.2);
        }
        lastPinchDistance = distance;
      }
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (eventName) {
      stage.addEventListener(eventName, function (event) {
        pointers.delete(event.pointerId);
        if (pointers.size < 2) lastPinchDistance = 0;
      });
    });
    stage.addEventListener('wheel', function (event) {
      if (!el('tab-sala').classList.contains('active')) return;
      event.preventDefault();
      camDist = clamp(camDist + Math.sign(event.deltaY) * 0.55, 3.1, 9.2);
    }, { passive: false });
    stage.addEventListener('dblclick', function () {
      yaw = 0;
      pitch = 0.42;
      camDist = 6.4;
      setCameraMode('follow');
    });

    document.querySelectorAll('[data-camera-view]').forEach(function (button) {
      button.addEventListener('click', function () {
        setCameraMode(button.dataset.cameraView);
      });
    });

    const qualityButton = el('btnQuality3d');
    if (qualityButton) {
      qualityButton.addEventListener('click', function () {
        applyQuality((qualityIndex + 1) % QUALITY_LEVELS.length, true);
      });
    }

    const fullscreenButton = el('btnFullscreen3d');
    if (fullscreenButton && !stage.requestFullscreen) fullscreenButton.classList.add('hidden');
    if (fullscreenButton) {
      fullscreenButton.addEventListener('click', function () {
        if (document.fullscreenElement) {
          document.exitFullscreen();
        } else if (stage.requestFullscreen) {
          stage.requestFullscreen().then(function () { setTimeout(resize, 80); }).catch(function () {});
        }
      });
      document.addEventListener('fullscreenchange', function () { setTimeout(resize, 80); });
    }

    window.addEventListener('resize', resize);
    if (window.ResizeObserver) {
      new ResizeObserver(resize).observe(stage);
    }
  }

  function collides(x, z) {
    const radius = 0.34;
    if (x < ROOM.left + 0.48 || x > ROOM.right - 0.48 ||
        z < ROOM.front + 0.48 || z > ROOM.back - 0.48) return true;
    return obstacles.some(function (obstacle) {
      return Math.abs(x - obstacle.x) < obstacle.halfW + radius &&
             Math.abs(z - obstacle.z) < obstacle.halfD + radius;
    });
  }

  function updateLocal(dt, t) {
    if (!localAvatar) return;
    let inputX = joystick.x;
    let inputY = -joystick.y;
    inputY += (keys.w || keys.arrowup || keys['touch-up'] ? 1 : 0) -
              (keys.s || keys.arrowdown || keys['touch-down'] ? 1 : 0);
    inputX += (keys.d || keys.arrowright || keys['touch-right'] ? 1 : 0) -
              (keys.a || keys.arrowleft || keys['touch-left'] ? 1 : 0);
    const inputLength = Math.hypot(inputX, inputY);
    if (inputLength > 1) {
      inputX /= inputLength;
      inputY /= inputLength;
    }
    const forwardX = -Math.sin(yaw);
    const forwardZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const maxSpeed = keys.shift ? 5.0 : 3.35;
    const desiredX = (forwardX * inputY + rightX * inputX) * maxSpeed;
    const desiredZ = (forwardZ * inputY + rightZ * inputX) * maxSpeed;
    velocity.x = damp(velocity.x, desiredX, inputLength > 0.03 ? 9 : 12, dt);
    velocity.z = damp(velocity.z, desiredZ, inputLength > 0.03 ? 9 : 12, dt);

    const oldX = localAvatar.position.x;
    const oldZ = localAvatar.position.z;
    const nextX = oldX + velocity.x * dt;
    const nextZ = oldZ + velocity.z * dt;
    if (!collides(nextX, oldZ)) localAvatar.position.x = nextX;
    else velocity.x *= 0.25;
    if (!collides(localAvatar.position.x, nextZ)) localAvatar.position.z = nextZ;
    else velocity.z *= 0.25;

    localSpeed = Math.hypot(localAvatar.position.x - oldX, localAvatar.position.z - oldZ) / Math.max(dt, 0.001);
    if (inputLength > 0.05 && localSpeed > 0.08) {
      const targetRotation = Math.atan2(desiredX, desiredZ);
      localAvatar.rotation.y = angleLerp(localAvatar.rotation.y, targetRotation, 11, dt);
    }
    animateAvatar(localAvatar, localSpeed, dt, t);
  }

  function updateRemotes(dt, t) {
    Object.keys(remotes).forEach(function (id) {
      const remote = remotes[id];
      const position = remote.group.position;
      const oldX = position.x;
      const oldZ = position.z;
      const dx = remote.target.x - position.x;
      const dz = remote.target.z - position.z;
      const distance = Math.hypot(dx, dz);
      if (distance > 3.2) {
        position.x = remote.target.x;
        position.z = remote.target.z;
      } else {
        position.x = damp(position.x, remote.target.x, 9, dt);
        position.z = damp(position.z, remote.target.z, 9, dt);
      }
      const speed = Math.hypot(position.x - oldX, position.z - oldZ) / Math.max(dt, 0.001);
      remote.group.rotation.y = angleLerp(remote.group.rotation.y, remote.target.rot, 9, dt);
      animateAvatar(remote.group, speed, dt, t + id.length * 0.37);
    });
  }

  function updatePreview(dt, t) {
    if (!previewGroup || !previewGroup.visible) return;
    previewAvatars.forEach(function (avatar, index) {
      const base = avatar.userData.previewBase;
      if (index === 1) {
        avatar.position.x = base.x + Math.sin(t * 0.42) * 0.55;
        avatar.position.z = base.z + Math.cos(t * 0.42) * 0.38;
        avatar.rotation.y = Math.atan2(Math.cos(t * 0.42), -Math.sin(t * 0.42));
        animateAvatar(avatar, 0.72, dt, t);
      } else {
        avatar.position.x = base.x;
        avatar.position.z = base.z;
        avatar.rotation.y = base.rot + Math.sin(t * 0.35 + index) * 0.08;
        animateAvatar(avatar, 0, dt, t + index);
      }
    });
  }

  function updateCamera(dt, t) {
    if (xrSession) return;
    let desiredPosition;
    let desiredTarget;
    if (!localAvatar) {
      const orbit = Math.sin(t * 0.16) * 0.34;
      desiredPosition = new THREE.Vector3(1.35 + Math.sin(orbit) * 1.0, 1.86, 8.95);
      desiredTarget = new THREE.Vector3(0, 0.94, 3.45);
    } else if (cameraMode === 'overview') {
      desiredPosition = new THREE.Vector3(7.15, 4.25, 5.15);
      desiredTarget = new THREE.Vector3(-0.4, 0.85, -1.35);
    } else if (cameraMode === 'board') {
      desiredPosition = new THREE.Vector3(0, 2.35, 1.65);
      desiredTarget = new THREE.Vector3(0, 2.45, ROOM.front);
    } else {
      const avatarPosition = localAvatar.position;
      desiredTarget = new THREE.Vector3(avatarPosition.x, 1.28, avatarPosition.z);
      const offset = new THREE.Vector3(
        Math.sin(yaw) * Math.cos(pitch),
        Math.sin(pitch),
        Math.cos(yaw) * Math.cos(pitch)
      ).multiplyScalar(camDist);
      // A câmera pode sair da sala; a parede que ficaria na frente some
      // (efeito "casa de boneca"), em vez de esmagar a câmera no avatar.
      desiredPosition = desiredTarget.clone().add(offset);
    }

    if (!cameraPosition) cameraPosition = desiredPosition.clone();
    if (!cameraTarget) cameraTarget = desiredTarget.clone();
    const positionLambda = cameraMode === 'follow' && localAvatar ? 7.5 : 3.2;
    cameraPosition.x = damp(cameraPosition.x, desiredPosition.x, positionLambda, dt);
    cameraPosition.y = damp(cameraPosition.y, desiredPosition.y, positionLambda, dt);
    cameraPosition.z = damp(cameraPosition.z, desiredPosition.z, positionLambda, dt);
    cameraTarget.x = damp(cameraTarget.x, desiredTarget.x, 9, dt);
    cameraTarget.y = damp(cameraTarget.y, desiredTarget.y, 9, dt);
    cameraTarget.z = damp(cameraTarget.z, desiredTarget.z, 9, dt);
    camera.position.copy(cameraPosition);
    camera.lookAt(cameraTarget);
    updateWallVisibility();
  }

  function updateWallVisibility() {
    if (!frontWallGroup || xrSession) return;
    const p = cameraPosition;
    frontWallGroup.visible = p.z >= ROOM.front - 0.12;
    backWallGroup.visible = p.z <= ROOM.back + 0.12;
    leftWallGroup.visible = p.x >= ROOM.left - 0.12;
    rightWallGroup.visible = p.x <= ROOM.right + 0.12;
    ceilingGroup.visible = p.y <= ROOM.height + 0.05 &&
      p.z <= ROOM.back + 0.12 && p.z >= ROOM.front - 0.12 &&
      p.x >= ROOM.left - 0.12 && p.x <= ROOM.right + 0.12;
  }

  function updateEnvironment(dt, t) {
    if (clockHands) {
      const now = new Date();
      const seconds = now.getSeconds() + now.getMilliseconds() / 1000;
      const minutes = now.getMinutes() + seconds / 60;
      const hours = (now.getHours() % 12) + minutes / 60;
      clockHands.second.rotation.z = -seconds / 60 * Math.PI * 2;
      clockHands.minute.rotation.z = -minutes / 60 * Math.PI * 2;
      clockHands.hour.rotation.z = -hours / 12 * Math.PI * 2;
    }
    if (dust && dust.visible) {
      dust.rotation.y = Math.sin(t * 0.025) * 0.018;
      dust.position.y = Math.sin(t * 0.16) * 0.045;
    }
    if (furniture && furniture.userData.globe) {
      furniture.userData.globe.rotation.y += dt * 0.22;
    }
    if (projectorLens) {
      projectorLens.material.emissiveIntensity = 0.78 + Math.sin(t * 7) * 0.05;
    }
  }

  function updateDynamicResolution(dt, t) {
    if (!renderer || xrSession) return;
    frameTimeAverage = frameTimeAverage * 0.94 + dt * 1000 * 0.06;
    if (t - lastQualityCheck < 2.4) return;
    lastQualityCheck = t;
    const quality = QUALITY_LEVELS[qualityIndex];
    const maxRatio = Math.min(window.devicePixelRatio || 1, quality.pixelRatio);
    let nextRatio = dynamicPixelRatio;
    if (frameTimeAverage > 27 && dynamicPixelRatio > 1) {
      nextRatio = Math.max(1, dynamicPixelRatio - 0.16);
    } else if (frameTimeAverage < 15.5 && dynamicPixelRatio < maxRatio) {
      nextRatio = Math.min(maxRatio, dynamicPixelRatio + 0.10);
    }
    if (Math.abs(nextRatio - dynamicPixelRatio) > 0.01) {
      dynamicPixelRatio = nextRatio;
      resize();
    }
  }

  function loop() {
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    const roomTab = el('tab-sala');
    const visible = !roomTab || roomTab.classList.contains('active') || xrSession || cameraStream;
    if (!visible) return;
    updateLocal(dt, t);
    updateRemotes(dt, t);
    updatePreview(dt, t);
    updateEnvironment(dt, t);
    updateCamera(dt, t);
    updateDynamicResolution(dt, t);
    renderer.render(scene, camera);
  }

  function init() {
    if (started) {
      resize();
      return true;
    }
    stage = el('stage');
    wrap = el('canvasWrap');
    overlay = el('stageOverlay');
    video = el('cameraVideo');
    if (typeof THREE === 'undefined') {
      overlay.textContent = 'Não consegui carregar a biblioteca 3D (Three.js). Verifique sua internet e recarregue a página.';
      overlay.classList.remove('hidden');
      return false;
    }
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace; else renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 0);
    wrap.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x9fd8ef);
    scene.fog = new THREE.Fog(0xd7edf5, 24, 46);
    camera = new THREE.PerspectiveCamera(54, 16 / 10, 0.08, 80);
    camera.position.set(0, 3.95, 5.28);
    cameraTarget = new THREE.Vector3(0, 1.18, -1.45);
    cameraPosition = camera.position.clone();

    world = new THREE.Group();
    scene.add(world);
    effects = new THREE.Group();
    world.add(effects);
    avatarsGroup = new THREE.Group();
    world.add(avatarsGroup);

    buildLights();
    buildRoom();
    bindControls();

    const isSmallScreen = Math.min(window.innerWidth, window.innerHeight) < 760;
    const cores = navigator.hardwareConcurrency || 4;
    qualityIndex = !isSmallScreen && cores >= 6 ? 0 : cores <= 3 ? 2 : 1;
    applyQuality(qualityIndex, false);
    setCameraMode('follow');

    clock = new THREE.Clock();
    started = true;
    resize();
    renderer.setAnimationLoop(loop);
    return true;
  }

  function setLocal(name, color, avatarConfig) {
    if (!init()) return;
    localAvatarConfig = normalizeAvatarConfig(avatarConfig, color);
    pendingPreviewAvatar = { name: name, color: color, avatar: localAvatarConfig };
    if (localAvatar) disposeAvatar(localAvatar);
    if (previewGroup) previewGroup.visible = false;
    localAvatar = makeAvatar(name, color, localAvatarConfig);
    localAvatar.position.set(0, 0, 3.85);
    localAvatar.rotation.y = Math.PI;
    avatarsGroup.add(localAvatar);
    velocity.x = 0;
    velocity.z = 0;
    yaw = 0;
    pitch = 0.42;
    camDist = 6.4;
    cameraPosition = null;
    cameraTarget = null;
    setCameraMode('follow');
    overlay.classList.add('hidden');
    resize();
  }

  function updateLocalAvatar(name, color, avatarConfig) {
    localAvatarConfig = normalizeAvatarConfig(avatarConfig, color);
    pendingPreviewAvatar = { name: name, color: color, avatar: localAvatarConfig };
    if (!started || !localAvatar) {
      updatePreviewAvatar(name, color, localAvatarConfig);
      return;
    }
    const position = localAvatar.position.clone();
    const rotation = localAvatar.rotation.clone();
    const old = localAvatar;
    localAvatar = makeAvatar(name, color, localAvatarConfig);
    localAvatar.position.copy(position);
    localAvatar.rotation.copy(rotation);
    avatarsGroup.add(localAvatar);
    disposeAvatar(old);
  }

  function addRemote(id, name, color, x, z, avatarConfig) {
    if (!init() || remotes[id]) return;
    const cfg = normalizeAvatarConfig(avatarConfig, color);
    const group = makeAvatar(name, color, cfg);
    const safeX = typeof x === 'number' && isFinite(x) ? clamp(x, -7.3, 7.3) : 0;
    const safeZ = typeof z === 'number' && isFinite(z) ? clamp(z, -5.2, 5.2) : 3.6;
    group.position.set(safeX, 0, safeZ);
    group.rotation.y = Math.PI;
    avatarsGroup.add(group);
    remotes[id] = {
      group: group,
      name: name,
      color: color,
      avatar: cfg,
      target: { x: safeX, z: safeZ, rot: Math.PI }
    };
  }

  function updateRemote(id, x, z, rot) {
    const remote = remotes[id];
    if (!remote || typeof x !== 'number' || typeof z !== 'number') return;
    remote.target.x = clamp(x, -7.3, 7.3);
    remote.target.z = clamp(z, -5.2, 5.2);
    if (typeof rot === 'number' && isFinite(rot)) remote.target.rot = rot;
  }

  function updateRemoteAvatar(id, name, color, avatarConfig) {
    const remote = remotes[id];
    if (!remote) return;
    const cfg = normalizeAvatarConfig(avatarConfig, color);
    const position = remote.group.position.clone();
    const rotation = remote.group.rotation.clone();
    const old = remote.group;
    remote.group = makeAvatar(name, color, cfg);
    remote.group.position.copy(position);
    remote.group.rotation.copy(rotation);
    remote.name = name;
    remote.color = color;
    remote.avatar = cfg;
    avatarsGroup.add(remote.group);
    disposeAvatar(old);
  }

  function removeRemote(id) {
    if (!remotes[id]) return;
    disposeAvatar(remotes[id].group);
    delete remotes[id];
  }

  function clearRemotes() {
    Object.keys(remotes).forEach(removeRemote);
  }

  function clearLocal() {
    if (localAvatar) {
      disposeAvatar(localAvatar);
      localAvatar = null;
    }
    velocity.x = 0;
    velocity.z = 0;
    if (previewGroup) previewGroup.visible = true;
    if (overlay) {
      overlay.textContent = 'Pré-visualização da sala nova. Entre numa sala ou toque em “Testar sozinho” para controlar seu avatar.';
      overlay.classList.remove('hidden');
    }
    cameraPosition = null;
    cameraTarget = null;
  }

  function getLocalState() {
    if (!localAvatar) return null;
    return {
      x: Math.round(localAvatar.position.x * 100) / 100,
      z: Math.round(localAvatar.position.z * 100) / 100,
      rot: Math.round(localAvatar.rotation.y * 100) / 100
    };
  }

  function refreshBoard() {
    if (boardTexture) boardTexture.needsUpdate = true;
  }

  function startCamera(onStatus) {
    if (!init()) return Promise.resolve(false);
    if (!window.isSecureContext) {
      onStatus('A câmera só funciona em HTTPS (GitHub Pages) ou localhost.');
      return Promise.resolve(false);
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onStatus('Este navegador não permite acessar a câmera aqui.');
      return Promise.resolve(false);
    }
    return navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false
    }).then(function (stream) {
      cameraStream = stream;
      video.srcObject = stream;
      video.classList.remove('hidden');
      stage.classList.add('camera-on');
      scene.background = null;
      scene.fog = null;
      if (architecture) architecture.visible = false;
      if (exterior) exterior.visible = false;
      if (exteriorGround) exteriorGround.visible = false;
      if (previewGroup) previewGroup.visible = false;
      el('btnCamera').classList.add('hidden');
      el('btnStopCamera').classList.remove('hidden');
      onStatus('Modo câmera ligado: os móveis e avatares 3D estão sobrepostos à imagem da câmera (sobreposição, não RA completa).');
      return true;
    }).catch(function () {
      onStatus('Não consegui abrir a câmera. Verifique a permissão do navegador e tente de novo.');
      return false;
    });
  }

  function stopCamera(onStatus) {
    if (cameraStream) cameraStream.getTracks().forEach(function (track) { track.stop(); });
    cameraStream = null;
    if (video) {
      video.srcObject = null;
      video.classList.add('hidden');
    }
    if (stage) stage.classList.remove('camera-on');
    if (scene) {
      scene.background = new THREE.Color(0x9fd8ef);
      scene.fog = new THREE.Fog(0xd7edf5, 24, 46);
    }
    if (architecture) architecture.visible = true;
    if (exterior) exterior.visible = true;
    if (exteriorGround) exteriorGround.visible = true;
    if (previewGroup && !localAvatar) previewGroup.visible = true;
    el('btnCamera').classList.remove('hidden');
    el('btnStopCamera').classList.add('hidden');
    if (onStatus) onStatus('Câmera fechada. Você voltou para a sala 3D normal.');
  }

  function startWebXR(onStatus) {
    if (!init()) return Promise.resolve(false);
    if (!window.isSecureContext) {
      onStatus('RA (WebXR) só funciona em HTTPS (GitHub Pages) ou localhost.');
      return Promise.resolve(false);
    }
    if (!navigator.xr) {
      onStatus('Este aparelho/navegador não tem WebXR. Use o “Modo câmera” como alternativa.');
      return Promise.resolve(false);
    }
    return navigator.xr.isSessionSupported('immersive-ar').then(function (supported) {
      if (!supported) {
        onStatus('RA imersiva não é suportada neste aparelho/navegador. Use o “Modo câmera” como alternativa.');
        return false;
      }
      return navigator.xr.requestSession('immersive-ar', {
        optionalFeatures: ['local-floor', 'bounded-floor']
      }).then(function (session) {
        xrSession = session;
        renderer.xr.enabled = true;
        world.scale.setScalar(0.105);
        world.position.set(0, 0.12, -1.85);
        scene.background = null;
        scene.fog = null;
        if (architecture) architecture.visible = true;
        if (exterior) exterior.visible = true;
        if (exteriorGround) exteriorGround.visible = false;
        [frontWallGroup, backWallGroup, leftWallGroup, rightWallGroup, ceilingGroup].forEach(function (group) {
          if (group) group.visible = true;
        });
        session.addEventListener('end', function () {
          xrSession = null;
          world.scale.setScalar(1);
          world.position.set(0, 0, 0);
          scene.background = new THREE.Color(0x9fd8ef);
          scene.fog = new THREE.Fog(0xd7edf5, 24, 46);
          if (exteriorGround) exteriorGround.visible = true;
          onStatus('Você saiu da RA e voltou para a sala 3D normal.');
          resize();
        });
        return Promise.resolve(renderer.xr.setSession(session)).then(function () {
          onStatus('RA ligada! A sala em miniatura está à sua frente. Mova o aparelho para olhar ao redor.');
          return true;
        });
      });
    }).catch(function () {
      onStatus('Não consegui iniciar a RA. Verifique a permissão de câmera/RA e tente o “Modo câmera”.');
      return false;
    });
  }

  window.Room3D = {
    init: init,
    onShow: function () {
      if (init()) resize();
    },
    setLocal: setLocal,
    updateLocalAvatar: updateLocalAvatar,
    updatePreviewAvatar: updatePreviewAvatar,
    addRemote: addRemote,
    updateRemote: updateRemote,
    updateRemoteAvatar: updateRemoteAvatar,
    removeRemote: removeRemote,
    clearRemotes: clearRemotes,
    clearLocal: clearLocal,
    getLocalState: getLocalState,
    refreshBoard: refreshBoard,
    startCamera: startCamera,
    stopCamera: stopCamera,
    startWebXR: startWebXR
  };
})();
