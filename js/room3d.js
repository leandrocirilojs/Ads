/*
 * room3d.js — sala de aula 3D (Three.js), avatares, movimentação,
 * modo câmera (sobreposição) e RA de verdade via WebXR quando o
 * aparelho/navegador suporta.
 */
(function () {
  'use strict';

  var stage, wrap, overlay, video;
  var renderer, scene, camera, world, shell, furniture, avatarsGroup, boardTexture;
  var localAvatar = null;
  var remotes = {}; // id -> { group, target:{x,z,rot}, name, color }
  var keys = {};
  var yaw = 0, camDist = 7.5;
  var started = false, cameraStream = null, xrSession = null;
  var clock = null;

  function el(id) { return document.getElementById(id); }
  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

  function makeNameSprite(name, color) {
    var canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 64;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(8,20,18,0.72)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(18, 8, 220, 44, 20); else ctx.rect(18, 8, 220, 44);
    ctx.fill();
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(44, 30, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 25px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(name || 'Aluno').slice(0, 16), 140, 31);
    var texture = new THREE.CanvasTexture(canvas);
    var sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
    sprite.scale.set(1.7, 0.42, 1);
    sprite.position.y = 2.05;
    return sprite;
  }

  function makeAvatar(name, color) {
    var group = new THREE.Group();
    var mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.55 });
    var dark = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.7 });
    var skin = new THREE.MeshStandardMaterial({ color: 0xf2c49b, roughness: 0.65 });

    var body = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.38, 0.85, 20), mat);
    body.position.y = 0.78; group.add(body);
    var head = new THREE.Mesh(new THREE.SphereGeometry(0.30, 24, 18), skin);
    head.position.y = 1.48; group.add(head);
    var cap = new THREE.Mesh(new THREE.SphereGeometry(0.315, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.45), mat);
    cap.position.y = 1.52; group.add(cap);
    [-0.11, 0.11].forEach(function (x) {
      var eye = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), dark);
      eye.position.set(x, 1.50, 0.275); group.add(eye);
    });
    [-0.42, 0.42].forEach(function (x) {
      var arm = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.62, 12), mat);
      arm.position.set(x, 0.88, 0); arm.rotation.z = x < 0 ? 0.25 : -0.25; group.add(arm);
      var leg = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.42, 12), dark);
      leg.position.set(x * 0.45, 0.21, 0); group.add(leg);
    });
    group.add(makeNameSprite(name, color));
    group.userData.bodyParts = group.children.slice();
    return group;
  }

  function box(w, h, d, color, x, y, z, parent) {
    var mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color: color, roughness: 0.85 })
    );
    mesh.position.set(x, y, z);
    (parent || world).add(mesh);
    return mesh;
  }

  function buildRoom() {
    shell = new THREE.Group(); furniture = new THREE.Group();
    world.add(shell); world.add(furniture);

    // Chão e paredes (sala de 14 x 10, lousa na parede do fundo, z = -5)
    var floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 10),
      new THREE.MeshStandardMaterial({ color: 0xb08968, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2; shell.add(floor);
    box(14, 4.2, 0.2, 0xf3ead8, 0, 2.1, -5.1, shell);          // fundo
    box(0.2, 4.2, 10, 0xe7f0ec, -7.1, 2.1, 0, shell);           // esquerda
    box(0.2, 4.2, 10, 0xe7f0ec, 7.1, 2.1, 0, shell);            // direita
    box(14, 0.18, 10, 0xffffff, 0, 4.25, 0, shell);             // teto
    box(14, 0.5, 0.24, 0x0f766e, 0, 0.25, -5.05, shell);        // rodapé colorido

    // Lousa: usa o mesmo canvas da lousa compartilhada como textura.
    var boardCanvas = el('board');
    boardTexture = new THREE.CanvasTexture(boardCanvas);
    var board = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 2.5),
      new THREE.MeshBasicMaterial({ map: boardTexture }));
    board.position.set(0, 2.25, -4.97); shell.add(board);
    box(7.5, 0.14, 0.1, 0x7c4a21, 0, 3.57, -4.98, shell);
    box(7.5, 0.14, 0.16, 0x7c4a21, 0, 0.93, -4.94, shell);

    // Janelas laterais e relógio
    [-2.6, 0.4, 3.4].forEach(function (z) {
      var win = box(0.08, 1.7, 2.1, 0xbfe8ff, -6.96, 2.5, z, shell);
      win.material = new THREE.MeshBasicMaterial({ color: 0xbfe8ff });
    });
    var clockMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.08, 28),
      new THREE.MeshStandardMaterial({ color: 0xffffff }));
    clockMesh.rotation.x = Math.PI / 2; clockMesh.position.set(5.6, 3.4, -4.95); shell.add(clockMesh);

    // Mesas e cadeiras em fileiras, deixando corredor no meio
    var tableColor = 0x8a5a33, chairColors = [0x0f766e, 0x2563eb, 0xdb2777, 0xd97706];
    [-4.4, -2.2, 2.2, 4.4].forEach(function (x, col) {
      [-2.4, -0.4, 1.6].forEach(function (z, row) {
        box(1.5, 0.09, 0.85, tableColor, x, 0.78, z, furniture);
        [[-0.65, -0.32], [0.65, -0.32], [-0.65, 0.32], [0.65, 0.32]].forEach(function (o) {
          box(0.08, 0.78, 0.08, 0x4b5563, x + o[0], 0.39, z + o[1], furniture);
        });
        box(0.62, 0.08, 0.58, chairColors[(col + row) % 4], x, 0.48, z + 0.78, furniture);
        box(0.62, 0.7, 0.08, chairColors[(col + row) % 4], x, 0.85, z + 1.05, furniture);
        // "caderno" sobre a mesa
        box(0.42, 0.03, 0.55, 0xffffff, x - 0.25, 0.845, z, furniture);
      });
    });

    // Mesa do professor, estante e planta
    box(2.4, 0.1, 1, 0x6b4423, 0, 0.85, -3.9, furniture);
    box(2.2, 0.8, 0.85, 0x7c4a21, 0, 0.42, -3.9, furniture);
    box(0.16, 2.6, 3.4, 0x7c4a21, 6.75, 1.3, 1.2, furniture);
    for (var i = 0; i < 14; i++) {
      box(0.1, 0.5 + (i % 3) * 0.09, 0.16, chairColors[i % 4], 6.62, 0.85 + Math.floor(i / 7) * 0.85, -0.1 + (i % 7) * 0.42, furniture);
    }
    var pot = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.26, 0.55, 16),
      new THREE.MeshStandardMaterial({ color: 0xb45309 }));
    pot.position.set(-6.2, 0.28, -4.1); furniture.add(pot);
    var leaves = new THREE.Mesh(new THREE.SphereGeometry(0.62, 16, 12),
      new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.9 }));
    leaves.position.set(-6.2, 1.15, -4.1); furniture.add(leaves);
  }

  function resize() {
    if (!renderer || !stage) return;
    var w = stage.clientWidth || 640, h = stage.clientHeight || 480;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function isTyping() {
    var a = document.activeElement;
    return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
  }

  function bindControls() {
    window.addEventListener('keydown', function (e) {
      if (isTyping()) return;
      keys[e.key.toLowerCase()] = true;
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(e.key.toLowerCase()) &&
          el('tab-sala').classList.contains('active')) e.preventDefault();
    });
    window.addEventListener('keyup', function (e) { keys[e.key.toLowerCase()] = false; });
    document.querySelectorAll('[data-move]').forEach(function (btn) {
      var dir = btn.dataset.move;
      var on = function (e) { e.preventDefault(); keys['touch-' + dir] = true; };
      var off = function () { keys['touch-' + dir] = false; };
      btn.addEventListener('pointerdown', on);
      btn.addEventListener('pointerup', off);
      btn.addEventListener('pointerleave', off);
      btn.addEventListener('pointercancel', off);
    });
    // Arrastar na sala gira a câmera ao redor do avatar.
    var dragging = null;
    wrap.addEventListener('pointerdown', function (e) { dragging = e.clientX; });
    wrap.addEventListener('pointermove', function (e) {
      if (dragging === null) return;
      yaw -= (e.clientX - dragging) * 0.006;
      dragging = e.clientX;
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
      wrap.addEventListener(ev, function () { dragging = null; });
    });
    wrap.addEventListener('wheel', function (e) {
      camDist = clamp(camDist + Math.sign(e.deltaY) * 0.7, 4.5, 11);
    }, { passive: true });
    window.addEventListener('resize', resize);
  }

  function updateLocal(dt, t) {
    if (!localAvatar) return;
    var fwd = (keys['w'] || keys['arrowup'] || keys['touch-up'] ? 1 : 0) -
              (keys['s'] || keys['arrowdown'] || keys['touch-down'] ? 1 : 0);
    var side = (keys['d'] || keys['arrowright'] || keys['touch-right'] ? 1 : 0) -
               (keys['a'] || keys['arrowleft'] || keys['touch-left'] ? 1 : 0);
    var moving = fwd !== 0 || side !== 0;
    if (moving) {
      var fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      var rx = Math.cos(yaw), rz = -Math.sin(yaw);
      var vx = fx * fwd + rx * side, vz = fz * fwd + rz * side;
      var len = Math.hypot(vx, vz) || 1;
      var speed = 3.4;
      localAvatar.position.x = clamp(localAvatar.position.x + vx / len * speed * dt, -6.4, 6.4);
      localAvatar.position.z = clamp(localAvatar.position.z + vz / len * speed * dt, -4.3, 4.5);
      localAvatar.rotation.y = Math.atan2(vx, vz);
    }
    // Balanço leve ao andar / respiração parado
    localAvatar.position.y = moving ? Math.abs(Math.sin(t * 9)) * 0.07 : Math.sin(t * 2) * 0.015;
    localAvatar.userData.moving = moving;
  }

  function updateRemotes(dt, t) {
    Object.keys(remotes).forEach(function (id) {
      var r = remotes[id];
      var p = r.group.position;
      var dx = r.target.x - p.x, dz = r.target.z - p.z;
      var dist = Math.hypot(dx, dz);
      p.x += dx * Math.min(1, dt * 8);
      p.z += dz * Math.min(1, dt * 8);
      p.y = dist > 0.05 ? Math.abs(Math.sin(t * 9 + id.length)) * 0.07 : Math.sin(t * 2 + id.length) * 0.015;
      // Gira suavemente para a direção informada
      var diff = r.target.rot - r.group.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      r.group.rotation.y += diff * Math.min(1, dt * 8);
    });
  }

  function loop() {
    var dt = Math.min(clock.getDelta(), 0.05);
    var t = clock.elapsedTime;
    updateLocal(dt, t);
    updateRemotes(dt, t);
    if (!xrSession && localAvatar) {
      var p = localAvatar.position;
      var cx = clamp(p.x + Math.sin(yaw) * camDist, -9.5, 9.5);
      var cz = clamp(p.z + Math.cos(yaw) * camDist, -8, 10.5);
      camera.position.set(cx, 4.6, cz);
      camera.lookAt(p.x, 1.1, p.z);
    }
    renderer.render(scene, camera);
  }

  function init() {
    if (started) { resize(); return true; }
    stage = el('stage'); wrap = el('canvasWrap'); overlay = el('stageOverlay'); video = el('cameraVideo');
    if (typeof THREE === 'undefined') {
      overlay.textContent = 'Não consegui carregar a biblioteca 3D (Three.js). Verifique sua internet e recarregue a página.';
      overlay.classList.remove('hidden');
      return false;
    }
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    wrap.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1e2a4a);
    camera = new THREE.PerspectiveCamera(58, 4 / 3, 0.1, 100);
    camera.position.set(0, 4.6, 10);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x445544, 0.95));
    var sun = new THREE.DirectionalLight(0xffffff, 0.75);
    sun.position.set(6, 9, 4); scene.add(sun);
    var fill = new THREE.PointLight(0xfff2cc, 0.5, 30);
    fill.position.set(0, 3.8, 0); scene.add(fill);

    world = new THREE.Group(); scene.add(world);
    avatarsGroup = new THREE.Group(); world.add(avatarsGroup);
    buildRoom();
    bindControls();
    clock = new THREE.Clock();
    started = true;
    resize();
    renderer.setAnimationLoop(loop);
    return true;
  }

  function setLocal(name, color) {
    if (!init()) return;
    if (localAvatar) avatarsGroup.remove(localAvatar);
    localAvatar = makeAvatar(name, color);
    localAvatar.position.set(0, 0, 3.4);
    localAvatar.rotation.y = Math.PI; // olhando para a lousa
    avatarsGroup.add(localAvatar);
    overlay.classList.add('hidden');
    resize();
  }

  function addRemote(id, name, color, x, z) {
    if (!init() || remotes[id]) return;
    var group = makeAvatar(name, color);
    group.position.set(typeof x === 'number' ? x : (Math.random() * 6 - 3), 0, typeof z === 'number' ? z : 2.5);
    avatarsGroup.add(group);
    remotes[id] = { group: group, name: name, color: color, target: { x: group.position.x, z: group.position.z, rot: Math.PI } };
  }

  function updateRemote(id, x, z, rot) {
    var r = remotes[id];
    if (!r) return;
    r.target.x = clamp(x, -6.4, 6.4);
    r.target.z = clamp(z, -4.3, 4.5);
    if (typeof rot === 'number') r.target.rot = rot;
  }

  function removeRemote(id) {
    if (remotes[id]) { avatarsGroup.remove(remotes[id].group); delete remotes[id]; }
  }
  function clearRemotes() { Object.keys(remotes).forEach(removeRemote); }
  function clearLocal() {
    if (localAvatar) { avatarsGroup.remove(localAvatar); localAvatar = null; }
    if (overlay) overlay.classList.remove('hidden');
  }

  function getLocalState() {
    if (!localAvatar) return null;
    return {
      x: Math.round(localAvatar.position.x * 100) / 100,
      z: Math.round(localAvatar.position.z * 100) / 100,
      rot: Math.round(localAvatar.rotation.y * 100) / 100
    };
  }

  function refreshBoard() { if (boardTexture) boardTexture.needsUpdate = true; }

  /* ---------- Modo câmera (sobreposição, não é RA completa) ---------- */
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
    return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(function (stream) {
        cameraStream = stream;
        video.srcObject = stream;
        video.classList.remove('hidden');
        stage.classList.add('camera-on');
        scene.background = null;      // fundo transparente: aparece a câmera
        if (shell) shell.visible = false;
        el('btnCamera').classList.add('hidden');
        el('btnStopCamera').classList.remove('hidden');
        onStatus('Modo câmera ligado: a sala 3D está sobreposta à imagem da câmera (sobreposição, não RA completa).');
        return true;
      })
      .catch(function () {
        onStatus('Não consegui abrir a câmera. Verifique a permissão do navegador e tente de novo.');
        return false;
      });
  }
  function stopCamera(onStatus) {
    if (cameraStream) cameraStream.getTracks().forEach(function (t) { t.stop(); });
    cameraStream = null;
    if (video) { video.srcObject = null; video.classList.add('hidden'); }
    if (stage) stage.classList.remove('camera-on');
    if (scene) scene.background = new THREE.Color(0x1e2a4a);
    if (shell) shell.visible = true;
    el('btnCamera').classList.remove('hidden');
    el('btnStopCamera').classList.add('hidden');
    if (onStatus) onStatus('Câmera fechada. Você voltou para a sala 3D normal.');
  }

  /* ---------- RA de verdade (WebXR immersive-ar) ---------- */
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
        // A sala vira uma maquete à frente do aluno, para caber no ambiente real.
        world.scale.setScalar(0.14);
        world.position.set(0, 0.15, -1.9);
        scene.background = null;
        if (shell) shell.visible = true;
        session.addEventListener('end', function () {
          xrSession = null;
          world.scale.setScalar(1);
          world.position.set(0, 0, 0);
          scene.background = new THREE.Color(0x1e2a4a);
          onStatus('Você saiu da RA e voltou para a sala 3D normal.');
          resize();
        });
        // Promise.resolve: versões antigas do Three.js não retornam Promise aqui.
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
    onShow: function () { if (started) resize(); },
    setLocal: setLocal,
    addRemote: addRemote,
    updateRemote: updateRemote,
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
