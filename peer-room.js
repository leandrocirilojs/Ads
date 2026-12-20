/*
 * peer-room.js — interação entre alunos sem backend próprio.
 *
 * Como funciona (GitHub Pages é só arquivo estático, sem servidor):
 * - Quem cria a sala vira o "anfitrião" e ganha um código de 6 caracteres.
 * - Os colegas entram com o código e conectam direto no navegador do
 *   anfitrião via WebRTC (PeerJS usa a nuvem pública só para apresentar
 *   os navegadores; depois a conversa é direta entre eles).
 * - O anfitrião repassa presença, posições, chat e desenhos da lousa
 *   para os demais. Se o anfitrião fechar a aba, a sala acaba.
 */
(function () {
  'use strict';
  var P = window.ADSProtocol;

  function el(id) { return document.getElementById(id); }
  var statusEl = el('roomStatus'), hintEl = el('roomHint'), arHintEl = el('arHint');
  var nameInput = el('roomName'), colorInput = el('roomColor'), codeInput = el('roomCode');

  var mode = 'none'; // none | host | guest | solo
  var peer = null, hostConn = null;
  var guestConns = {};        // anfitrião: id do colega -> conexão
  var participants = {};      // id -> { name, color, avatar, host }
  var myId = null, myName = 'Aluno', myColor = '#0f766e', roomCode = '';
  var myAvatar = P.sanitizeAvatar(null, myColor);
  var avatarRefreshTimer = null;
  var lastAvatarRefreshKey = '';
  var posTimer = null, lastSentPos = null, joinTimer = null, botTimer = null;
  var strokes = [];

  /* ---------- perfil e personagem salvo neste aparelho ---------- */
  try {
    var profile = JSON.parse(localStorage.getItem('ads-estudos-ra.perfil') || '{}');
    if (profile.name) nameInput.value = profile.name;
    if (profile.color) colorInput.value = profile.color;
    myColor = P.sanitizeColor(colorInput.value);
    myAvatar = P.sanitizeAvatar(profile.avatar, myColor);
    myColor = myAvatar.shirtColor;
    colorInput.value = myColor;
  } catch (e) { /* sem perfil salvo */ }
  var urlCode = new URLSearchParams(location.search).get('sala');
  if (urlCode) codeInput.value = P.normalizeCode(urlCode);

  function avatarControls() {
    return Array.prototype.slice.call(document.querySelectorAll('[data-avatar-field]'));
  }
  function updateAvatarHeightLabel() {
    var label = el('avatarHeightValue');
    if (label) label.textContent = (1.78 * myAvatar.height).toFixed(2).replace('.', ',') + ' m';
  }
  function applyAvatarToUI() {
    avatarControls().forEach(function (control) {
      var field = control.getAttribute('data-avatar-field');
      if (control.type === 'checkbox') control.checked = !!myAvatar[field];
      else control.value = myAvatar[field];
    });
    colorInput.value = myAvatar.shirtColor;
    Array.prototype.forEach.call(document.querySelectorAll('[data-skin]'), function (button) {
      button.classList.toggle('active', button.getAttribute('data-skin').toLowerCase() === myAvatar.skinTone.toLowerCase());
    });
    updateAvatarHeightLabel();
  }
  function readAvatarFromUI() {
    var raw = {};
    avatarControls().forEach(function (control) {
      var field = control.getAttribute('data-avatar-field');
      raw[field] = control.type === 'checkbox' ? control.checked :
        control.type === 'range' ? Number(control.value) : control.value;
    });
    raw.shirtColor = P.sanitizeColor(colorInput.value);
    myAvatar = P.sanitizeAvatar(raw, raw.shirtColor);
    myColor = myAvatar.shirtColor;
    return myAvatar;
  }
  function saveProfile() {
    try {
      localStorage.setItem('ads-estudos-ra.perfil', JSON.stringify({
        name: myName,
        color: myColor,
        avatar: myAvatar
      }));
    } catch (e) {}
  }
  function readProfile() {
    myName = P.sanitizeName(nameInput.value);
    myColor = P.sanitizeColor(colorInput.value);
    readAvatarFromUI();
    nameInput.value = myName;
    applyAvatarToUI();
    saveProfile();
  }
  function refreshOwnAvatar(broadcast) {
    myName = P.sanitizeName(nameInput.value);
    myColor = P.sanitizeColor(colorInput.value);
    readAvatarFromUI();
    applyAvatarToUI();
    saveProfile();
    var refreshKey = myName + '|' + JSON.stringify(myAvatar) + '|' + mode;
    if (refreshKey === lastAvatarRefreshKey) return;
    lastAvatarRefreshKey = refreshKey;
    if (participants[myId]) {
      participants[myId].name = myName;
      participants[myId].color = myColor;
      participants[myId].avatar = myAvatar;
      renderParticipants();
    }
    if (mode !== 'none') window.Room3D.updateLocalAvatar(myName, myColor, myAvatar);
    else window.Room3D.updatePreviewAvatar(myName, myColor, myAvatar);
    if (broadcast && (mode === 'host' || mode === 'guest')) {
      sendToRoom({ type: 'avatar-update', id: myId, name: myName, color: myColor, avatar: myAvatar });
    }
  }
  function scheduleAvatarRefresh() {
    if (avatarRefreshTimer) clearTimeout(avatarRefreshTimer);
    avatarRefreshTimer = setTimeout(function () { refreshOwnAvatar(true); }, 180);
  }
  function setMyAvatar(avatar) {
    myAvatar = P.sanitizeAvatar(avatar, myColor);
    myColor = myAvatar.shirtColor;
    applyAvatarToUI();
    refreshOwnAvatar(true);
  }

  applyAvatarToUI();
  window.Room3D.updatePreviewAvatar(P.sanitizeName(nameInput.value), myColor, myAvatar);
  nameInput.addEventListener('input', scheduleAvatarRefresh);
  colorInput.addEventListener('input', function () {
    var shirt = document.querySelector('[data-avatar-field="shirtColor"]');
    if (shirt) shirt.value = colorInput.value;
    scheduleAvatarRefresh();
  });
  avatarControls().forEach(function (control) {
    control.addEventListener('input', function () {
      if (control.getAttribute('data-avatar-field') === 'shirtColor') colorInput.value = control.value;
      scheduleAvatarRefresh();
    });
    control.addEventListener('change', function () { refreshOwnAvatar(true); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-skin]'), function (button) {
    button.addEventListener('click', function () {
      myAvatar.skinTone = button.getAttribute('data-skin');
      applyAvatarToUI();
      refreshOwnAvatar(true);
    });
  });
  var avatarPresets = {
    student: { outfit: 'hoodie', shirtColor: '#0f766e', pantsStyle: 'jeans', pantsColor: '#24344d', shoeStyle: 'sneakers', shoeColor: '#f8fafc', accessory: 'backpack', accessoryColor: '#134e4a', glasses: 'none' },
    casual: { outfit: 'tshirt', shirtColor: '#2563eb', pantsStyle: 'shorts', pantsColor: '#334155', shoeStyle: 'slipons', shoeColor: '#f8fafc', accessory: 'cap', accessoryColor: '#111827', glasses: 'sunglasses' },
    professional: { outfit: 'shirt', shirtColor: '#e8eef7', pantsStyle: 'jeans', pantsColor: '#111827', shoeStyle: 'boots', shoeColor: '#3b2416', accessory: 'none', glasses: 'square' },
    sport: { outfit: 'tshirt', shirtColor: '#dc2626', pantsStyle: 'jogger', pantsColor: '#111827', shoeStyle: 'sneakers', shoeColor: '#f8fafc', accessory: 'headphones', accessoryColor: '#111827', glasses: 'none' }
  };
  Array.prototype.forEach.call(document.querySelectorAll('[data-avatar-preset]'), function (button) {
    button.addEventListener('click', function () {
      var preset = avatarPresets[button.getAttribute('data-avatar-preset')];
      if (preset) setMyAvatar(Object.assign({}, myAvatar, preset));
    });
  });
  el('btnRandomAvatar').addEventListener('click', function () { setMyAvatar(P.randomAvatar()); });
  el('btnResetAvatar').addEventListener('click', function () {
    setMyAvatar(Object.assign({}, P.DEFAULT_AVATAR, { shirtColor: '#0f766e' }));
  });

  /* ---------- UI: status, participantes e chat ---------- */
  function setStatus(text, online) {
    statusEl.textContent = text;
    statusEl.classList.toggle('online', !!online);
  }
  function setHint(text) { hintEl.textContent = text; }
  function renderParticipants() {
    var ids = Object.keys(participants);
    el('participantList').innerHTML = ids.length ? ids.map(function (id) {
      var p = participants[id];
      var label = p.name + (id === myId ? ' (você)' : '') + (p.host ? ' · anfitrião' : '');
      var div = document.createElement('div');
      div.className = 'item participant';
      var dot = document.createElement('span');
      dot.className = 'dot'; dot.style.background = p.color;
      var span = document.createElement('span'); span.textContent = label;
      div.appendChild(dot); div.appendChild(span);
      return div.outerHTML;
    }).join('') : '<p class="empty">Ninguém ainda.</p>';
  }
  function addChat(name, text, kind) {
    var box = el('chatMessages');
    var div = document.createElement('div');
    div.className = 'msg' + (kind === 'me' ? ' me' : kind === 'system' ? ' system' : '');
    if (kind !== 'system' && name) {
      var b = document.createElement('b'); b.textContent = name; div.appendChild(b);
    }
    div.appendChild(document.createTextNode(text));
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }
  function updateButtons() {
    var inRoom = mode !== 'none';
    el('btnLeaveRoom').classList.toggle('hidden', !inRoom);
    el('btnCreateRoom').disabled = inRoom;
    el('btnJoinRoom').disabled = inRoom;
    el('btnSoloRoom').disabled = inRoom;
    el('roomCodeBox').classList.toggle('hidden', !(mode === 'host' && roomCode));
    if (roomCode) el('roomCodeText').textContent = roomCode;
  }

  /* ---------- lousa compartilhada ---------- */
  var board = el('board'), bctx = board.getContext('2d');
  function paintBoardBackground() {
    bctx.fillStyle = '#14532d';
    bctx.fillRect(0, 0, board.width, board.height);
    bctx.fillStyle = 'rgba(255,255,255,0.75)';
    bctx.font = 'bold 44px system-ui, sans-serif';
    bctx.fillText('Lousa da turma', 36, 62);
  }
  function drawStroke(s) {
    bctx.strokeStyle = s.color;
    bctx.lineWidth = s.width || 4;
    bctx.lineCap = 'round'; bctx.lineJoin = 'round';
    bctx.beginPath();
    bctx.moveTo(s.x0 * board.width, s.y0 * board.height);
    bctx.lineTo(s.x1 * board.width, s.y1 * board.height);
    bctx.stroke();
  }
  function redrawBoard() {
    paintBoardBackground();
    strokes.forEach(drawStroke);
    window.Room3D.refreshBoard();
  }
  function applyStroke(s, remote) {
    if (!s || typeof s.x0 !== 'number') return;
    strokes.push(s);
    if (strokes.length > 4000) strokes.splice(0, strokes.length - 4000);
    drawStroke(s);
    window.Room3D.refreshBoard();
    if (!remote) sendToRoom({ type: 'board-stroke', stroke: s });
  }
  function clearBoard(remote) {
    strokes = [];
    redrawBoard();
    if (!remote) sendToRoom({ type: 'board-clear' });
  }
  paintBoardBackground();

  var drawing = null;
  function boardPoint(e) {
    var r = board.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))
    };
  }
  board.addEventListener('pointerdown', function (e) {
    drawing = boardPoint(e);
    board.setPointerCapture(e.pointerId);
  });
  board.addEventListener('pointermove', function (e) {
    if (!drawing) return;
    var p = boardPoint(e);
    applyStroke({ x0: drawing.x, y0: drawing.y, x1: p.x, y1: p.y, color: el('boardColor').value, width: 4 }, false);
    drawing = p;
  });
  ['pointerup', 'pointercancel'].forEach(function (ev) {
    board.addEventListener(ev, function () { drawing = null; });
  });
  el('btnClearBoard').addEventListener('click', function () { clearBoard(false); });

  /* ---------- envio de mensagens ---------- */
  function sendToRoom(msg) {
    if (mode === 'host') {
      P.relayRecipients(Object.keys(guestConns), myId).forEach(function (id) {
        if (guestConns[id].open) guestConns[id].send(msg);
      });
    } else if (mode === 'guest' && hostConn && hostConn.open) {
      hostConn.send(msg);
    }
    // No modo solo não há rede: desenho/chat ficam só neste aparelho.
  }
  function relayFromGuest(senderId, msg) {
    P.relayRecipients(Object.keys(guestConns), senderId).forEach(function (id) {
      if (guestConns[id].open) guestConns[id].send(msg);
    });
  }

  function startPosSync() {
    stopPosSync();
    posTimer = setInterval(function () {
      var pos = window.Room3D.getLocalState();
      if (!pos) return;
      if (lastSentPos && Math.abs(pos.x - lastSentPos.x) < 0.02 &&
          Math.abs(pos.z - lastSentPos.z) < 0.02 && Math.abs(pos.rot - lastSentPos.rot) < 0.02) return;
      lastSentPos = pos;
      sendToRoom({ type: 'pos', id: myId, x: pos.x, z: pos.z, rot: pos.rot });
    }, 120);
  }
  function stopPosSync() { if (posTimer) clearInterval(posTimer); posTimer = null; lastSentPos = null; }

  /* ---------- tratar mensagens recebidas ---------- */
  function handleMessage(msg, fromId) {
    if (!P.isValidMessage(msg)) return;
    switch (msg.type) {
      case 'presence': {
        var p = msg.participant;
        if (!p || p.id === myId) return;
        participants[p.id] = {
          name: P.sanitizeName(p.name),
          color: P.sanitizeColor(p.color),
          avatar: P.sanitizeAvatar(p.avatar, p.color),
          host: !!p.host
        };
        window.Room3D.addRemote(p.id, participants[p.id].name, participants[p.id].color, p.x, p.z, participants[p.id].avatar);
        addChat(null, participants[p.id].name + ' entrou na sala.', 'system');
        renderParticipants();
        break;
      }
      case 'leave': {
        var left = participants[msg.id];
        delete participants[msg.id];
        window.Room3D.removeRemote(msg.id);
        if (left) addChat(null, left.name + ' saiu da sala.', 'system');
        renderParticipants();
        break;
      }
      case 'pos':
        if (participants[msg.id]) { participants[msg.id].x = msg.x; participants[msg.id].z = msg.z; }
        window.Room3D.updateRemote(msg.id, msg.x, msg.z, msg.rot);
        break;
      case 'avatar-update': {
        if (!participants[msg.id] || msg.id === myId) break;
        participants[msg.id].name = P.sanitizeName(msg.name);
        participants[msg.id].color = P.sanitizeColor(msg.color);
        participants[msg.id].avatar = P.sanitizeAvatar(msg.avatar, msg.color);
        window.Room3D.updateRemoteAvatar(
          msg.id,
          participants[msg.id].name,
          participants[msg.id].color,
          participants[msg.id].avatar
        );
        renderParticipants();
        break;
      }
      case 'chat':
        addChat(P.sanitizeName(msg.name), P.clampText(msg.text, 300), msg.id === myId ? 'me' : 'other');
        break;
      case 'board-stroke':
        applyStroke(msg.stroke, true);
        break;
      case 'board-clear':
        clearBoard(true);
        addChat(null, 'A lousa foi apagada.', 'system');
        break;
      case 'error':
        addChat(null, msg.message || 'Algo deu errado na sala.', 'system');
        setHint(msg.message || 'Algo deu errado na sala.');
        break;
    }
    // Anfitrião repassa o que veio de um colega para os demais.
    if (mode === 'host' && fromId && ['pos', 'chat', 'board-stroke', 'board-clear', 'avatar-update'].includes(msg.type)) {
      relayFromGuest(fromId, msg);
    }
  }

  function enterRoomUI(statusText) {
    window.Room3D.setLocal(myName, myColor, myAvatar);
    renderParticipants();
    updateButtons();
    setStatus(statusText, true);
    startPosSync();
  }

  function leaveRoom(silent) {
    stopPosSync();
    if (joinTimer) clearTimeout(joinTimer);
    if (botTimer) clearInterval(botTimer);
    botTimer = null;
    Object.keys(guestConns).forEach(function (id) { try { guestConns[id].close(); } catch (e) {} });
    guestConns = {};
    if (hostConn) { try { hostConn.close(); } catch (e) {} hostConn = null; }
    if (peer) { try { peer.destroy(); } catch (e) {} peer = null; }
    mode = 'none'; myId = null; roomCode = ''; participants = {};
    window.Room3D.clearRemotes();
    window.Room3D.clearLocal();
    renderParticipants();
    updateButtons();
    setStatus('Fora da sala', false);
    if (!silent) addChat(null, 'Você saiu da sala.', 'system');
  }

  function peerErrorMessage(err) {
    var type = err && err.type;
    if (type === 'peer-unavailable') return 'Código inválido ou sala offline. Confira o código e se quem criou a sala está com a aba aberta.';
    if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
      return 'Não consegui conectar ao serviço de conexão (PeerJS). Verifique sua internet e tente de novo — ou use “Testar sozinho”.';
    }
    if (type === 'browser-incompatible') return 'Este navegador não suporta WebRTC, necessário para a sala entre alunos.';
    if (type === 'unavailable-id') return 'Esse código já está em uso. Tentando outro...';
    return 'Erro de conexão na sala. Tente de novo ou use “Testar sozinho”.';
  }
  function peerUnavailable() {
    return typeof Peer === 'undefined';
  }

  /* ---------- criar sala (anfitrião) ---------- */
  function createRoom(attempt) {
    readProfile();
    if (peerUnavailable()) {
      setHint('A biblioteca de conexão (PeerJS) não carregou. Verifique sua internet e recarregue a página — ou use “Testar sozinho”.');
      return;
    }
    attempt = attempt || 0;
    roomCode = P.generateCode();
    setStatus('Criando sala...', false);
    peer = new Peer(P.peerIdForCode(roomCode));

    peer.on('open', function (id) {
      mode = 'host'; myId = id;
      participants = {}; participants[myId] = { name: myName, color: myColor, avatar: myAvatar, host: true };
      enterRoomUI('Sala criada · código ' + roomCode);
      setHint('Compartilhe o código ' + roomCode + ' com a turma. Mantenha esta aba aberta: seu aparelho repassa as mensagens da sala.');
      addChat(null, 'Sala criada! Código: ' + roomCode + '. Compartilhe com os colegas.', 'system');
    });

    peer.on('connection', function (conn) {
      conn.on('data', function (msg) {
        if (!P.isValidMessage(msg)) return;
        if (msg.type === 'hello') {
          if (P.isRoomFull(Object.keys(participants).length)) {
            conn.send({ type: 'error', message: 'A sala está cheia (máximo de ' + P.MAX_PARTICIPANTS + ' alunos).' });
            setTimeout(function () { conn.close(); }, 300);
            return;
          }
          var guestId = conn.peer;
          var pos = window.Room3D.getLocalState() || { x: 0, z: 3.4 };
          participants[guestId] = {
            name: P.sanitizeName(msg.name),
            color: P.sanitizeColor(msg.color),
            avatar: P.sanitizeAvatar(msg.avatar, msg.color),
            host: false, x: msg.x, z: msg.z
          };
          participants[myId].x = pos.x; participants[myId].z = pos.z;
          guestConns[guestId] = conn;
          // Boas-vindas: lista de quem já está (com a posição atual) + desenhos da lousa.
          conn.send({
            type: 'welcome',
            participants: Object.keys(participants).map(function (id) {
              var p = participants[id];
              return { id: id, name: p.name, color: p.color, avatar: p.avatar, host: p.host, x: typeof p.x === 'number' ? p.x : 0, z: typeof p.z === 'number' ? p.z : 2.5 };
            }),
            strokes: strokes.slice(-1500)
          });
          window.Room3D.addRemote(guestId, participants[guestId].name, participants[guestId].color, msg.x, msg.z, participants[guestId].avatar);
          addChat(null, participants[guestId].name + ' entrou na sala.', 'system');
          renderParticipants();
          relayFromGuest(guestId, {
            type: 'presence',
            participant: { id: guestId, name: participants[guestId].name, color: participants[guestId].color, avatar: participants[guestId].avatar, x: msg.x, z: msg.z }
          });
          return;
        }
        handleMessage(msg, conn.peer);
      });
      var onGone = function () {
        var guestId = conn.peer;
        if (!participants[guestId]) return;
        var name = participants[guestId].name;
        delete participants[guestId];
        delete guestConns[guestId];
        window.Room3D.removeRemote(guestId);
        addChat(null, name + ' saiu da sala.', 'system');
        renderParticipants();
        relayFromGuest(guestId, { type: 'leave', id: guestId });
      };
      conn.on('close', onGone);
      conn.on('error', onGone);
    });

    peer.on('error', function (err) {
      if (err && err.type === 'unavailable-id' && attempt < 5) {
        try { peer.destroy(); } catch (e) {}
        createRoom(attempt + 1);
        return;
      }
      setHint(peerErrorMessage(err));
      if (mode !== 'host') leaveRoom(true);
    });
  }

  /* ---------- entrar com código (convidado) ---------- */
  function joinRoom() {
    readProfile();
    var code = P.normalizeCode(codeInput.value);
    codeInput.value = code;
    if (!P.isValidCode(code)) {
      setHint('Código inválido: são 6 letras/números, como ABC123. Confira e tente de novo.');
      codeInput.focus();
      return;
    }
    if (peerUnavailable()) {
      setHint('A biblioteca de conexão (PeerJS) não carregou. Verifique sua internet e recarregue a página — ou use “Testar sozinho”.');
      return;
    }
    roomCode = code;
    setStatus('Conectando à sala ' + code + '...', false);
    peer = new Peer();

    peer.on('open', function (id) {
      myId = id;
      hostConn = peer.connect(P.peerIdForCode(code), { reliable: true });
      joinTimer = setTimeout(function () {
        if (mode !== 'guest') {
          setHint('Não consegui entrar: código inválido, sala offline ou anfitrião com a aba fechada.');
          leaveRoom(true);
        }
      }, 12000);

      hostConn.on('open', function () {
        var pos = { x: Math.random() * 2 - 1, z: 3.85 };
        hostConn.send({ type: 'hello', name: myName, color: myColor, avatar: myAvatar, x: pos.x, z: pos.z });
      });
      hostConn.on('data', function (msg) {
        if (!P.isValidMessage(msg)) return;
        if (msg.type === 'welcome') {
          clearTimeout(joinTimer);
          mode = 'guest';
          participants = {};
          (msg.participants || []).forEach(function (p) {
            participants[p.id] = {
              name: P.sanitizeName(p.name),
              color: P.sanitizeColor(p.color),
              avatar: P.sanitizeAvatar(p.avatar, p.color),
              host: !!p.host
            };
            if (p.id !== myId) window.Room3D.addRemote(p.id, participants[p.id].name, participants[p.id].color, p.x, p.z, participants[p.id].avatar);
          });
          if (!participants[myId]) participants[myId] = { name: myName, color: myColor, avatar: myAvatar, host: false };
          strokes = Array.isArray(msg.strokes) ? msg.strokes : [];
          redrawBoard();
          enterRoomUI('Na sala ' + roomCode);
          setHint('Você entrou na sala ' + roomCode + '. Ande pela sala, use o chat e desenhe na lousa com a turma.');
          addChat(null, 'Você entrou na sala ' + roomCode + '.', 'system');
          return;
        }
        if (msg.type === 'error') {
          setHint(msg.message);
          addChat(null, msg.message, 'system');
          leaveRoom(true);
          return;
        }
        handleMessage(msg, null);
      });
      hostConn.on('close', function () {
        if (mode === 'guest') {
          addChat(null, 'A sala foi encerrada (o anfitrião saiu ou fechou a aba).', 'system');
          setHint('A sala foi encerrada pelo anfitrião. Crie uma nova sala ou entre com outro código.');
          leaveRoom(true);
        }
      });
      hostConn.on('error', function () {
        if (mode !== 'guest') {
          setHint('Não consegui entrar: código inválido, sala offline ou anfitrião com a aba fechada.');
          leaveRoom(true);
        }
      });
    });

    peer.on('error', function (err) {
      setHint(peerErrorMessage(err));
      if (mode !== 'guest') leaveRoom(true);
    });
  }

  /* ---------- modo solo (testar sem conexão) ---------- */
  function startSolo() {
    readProfile();
    mode = 'solo'; myId = 'solo-eu';
    participants = {};
    participants[myId] = { name: myName, color: myColor, avatar: myAvatar, host: true };
    var bots = [
      {
        id: 'bot-1', name: 'Colega (simulação)', color: '#2563eb', x: -1.15, z: 0.55,
        avatar: {
          skinTone: '#7c4a2d', faceShape: 'round', eyeColor: '#2b1a12',
          hairStyle: 'curly', hairColor: '#17110d', facialHair: 'beard', glasses: 'round',
          bodyType: 'athletic', height: 1.04, outfit: 'jacket', shirtColor: '#2563eb',
          pantsStyle: 'jeans', pantsColor: '#111827', shoeStyle: 'sneakers',
          shoeColor: '#f8fafc', accessory: 'headphones', accessoryColor: '#111827'
        }
      },
      {
        id: 'bot-2', name: 'Colega (simulação)', color: '#db2777', x: 1.35, z: -3.55,
        avatar: {
          skinTone: '#f2c49b', faceShape: 'oval', eyeColor: '#15803d',
          hairStyle: 'long', hairColor: '#6b3f22', facialHair: 'none', glasses: 'none',
          bodyType: 'slim', height: 0.97, outfit: 'sweater', shirtColor: '#db2777',
          pantsStyle: 'jogger', pantsColor: '#334155', shoeStyle: 'slipons',
          shoeColor: '#f8fafc', accessory: 'earrings', accessoryColor: '#d6b25e',
          freckles: true
        }
      }
    ];
    bots.forEach(function (b) {
      b.avatar = P.sanitizeAvatar(b.avatar, b.color);
      participants[b.id] = { name: b.name, color: b.color, avatar: b.avatar, host: false };
    });
    enterRoomUI('Modo solo (simulação)');
    bots.forEach(function (b) { window.Room3D.addRemote(b.id, b.name, b.color, b.x, b.z, b.avatar); });
    setHint('Modo solo: os dois colegas são simulação, só para você testar a sala, o chat e a lousa sem internet. Para interagir de verdade, crie uma sala e compartilhe o código.');
    addChat(null, 'Modo solo ligado. Os colegas aqui são simulação — crie uma sala para chamar a turma de verdade.', 'system');
    botTimer = setInterval(function () {
      bots.forEach(function (b, index) {
        var oldX = b.x, oldZ = b.z;
        if (index === 0) {
          // Corredor central, sem atravessar as mesas.
          b.x = Math.max(-1.35, Math.min(1.35, b.x + (Math.random() * 1.7 - 0.85)));
          b.z = Math.max(-3.45, Math.min(3.65, b.z + (Math.random() * 2.6 - 1.3)));
        } else {
          // Área livre em frente à lousa.
          b.x = Math.max(-3.7, Math.min(3.7, b.x + (Math.random() * 2.8 - 1.4)));
          b.z = Math.max(-3.75, Math.min(-3.25, b.z + (Math.random() * 0.45 - 0.22)));
        }
        window.Room3D.updateRemote(b.id, b.x, b.z, Math.atan2(b.x - oldX, b.z - oldZ));
      });
    }, 2600);
  }

  /* ---------- chat ---------- */
  el('chatForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var text = P.clampText(el('chatInput').value, 300);
    if (!text) return;
    el('chatInput').value = '';
    if (mode === 'none') {
      addChat(null, 'Entre numa sala (ou teste sozinho) para usar o chat.', 'system');
      return;
    }
    addChat(myName, text, 'me');
    sendToRoom({ type: 'chat', id: myId, name: myName, text: text });
    if (mode === 'solo') {
      var replies = [
        'Boa! (resposta de simulação)',
        'Entendi! Quando a turma entrar com o código, o chat é de verdade.',
        'Vamos desenhar isso na lousa?'
      ];
      setTimeout(function () {
        addChat('Colega (simulação)', replies[Math.floor(Math.random() * replies.length)], 'other');
      }, 900);
    }
  });

  /* ---------- botões ---------- */
  el('btnCreateRoom').addEventListener('click', function () { createRoom(0); });
  el('btnJoinRoom').addEventListener('click', joinRoom);
  el('btnSoloRoom').addEventListener('click', startSolo);
  el('btnLeaveRoom').addEventListener('click', function () { leaveRoom(false); });
  codeInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') joinRoom(); });

  function copyText(text, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { setHint(okMsg); }, function () { window.prompt('Copie:', text); });
    } else {
      window.prompt('Copie:', text);
    }
  }
  el('btnCopyCode').addEventListener('click', function () {
    copyText(roomCode, 'Código ' + roomCode + ' copiado. Mande para a turma!');
  });
  el('btnCopyLink').addEventListener('click', function () {
    var link = location.origin + location.pathname + '?sala=' + roomCode;
    copyText(link, 'Link da sala copiado. Quem abrir já cai com o código preenchido.');
  });

  el('btnWebXR').addEventListener('click', function () {
    if (mode === 'none') startSolo();
    window.Room3D.startWebXR(function (msg) { arHintEl.textContent = msg; });
  });
  el('btnCamera').addEventListener('click', function () {
    if (mode === 'none') startSolo();
    window.Room3D.startCamera(function (msg) { arHintEl.textContent = msg; });
  });
  el('btnStopCamera').addEventListener('click', function () {
    window.Room3D.stopCamera(function (msg) { arHintEl.textContent = msg; });
  });

  updateButtons();
  renderParticipants();
})();
