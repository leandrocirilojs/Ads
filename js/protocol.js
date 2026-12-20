/*
 * protocol.js — regras puras da sala (sem DOM, sem rede).
 * Fica separado para poder ser testado fora do navegador (Node) e
 * reaproveitado pelo peer-room.js.
 */
(function (global) {
  'use strict';

  // Letras/números sem ambiguidade visual (sem O/0, I/1, L) para ditar o código.
  var CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var CODE_LENGTH = 6;
  var MAX_PARTICIPANTS = 12;
  // Prefixo do id no PeerJS: evita colisão com outros apps que usam a nuvem pública.
  var PEER_PREFIX = 'ads-estudos-ra-';

  function generateCode(random) {
    var rand = typeof random === 'function' ? random : Math.random;
    var code = '';
    for (var i = 0; i < CODE_LENGTH; i++) {
      code += CODE_ALPHABET.charAt(Math.floor(rand() * CODE_ALPHABET.length));
    }
    return code;
  }

  function normalizeCode(code) {
    return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function isValidCode(code) {
    var c = normalizeCode(code);
    if (c.length !== CODE_LENGTH) return false;
    for (var i = 0; i < c.length; i++) {
      if (CODE_ALPHABET.indexOf(c.charAt(i)) === -1) return false;
    }
    return true;
  }

  function peerIdForCode(code) {
    return PEER_PREFIX + normalizeCode(code).toLowerCase();
  }

  function sanitizeName(name) {
    var clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    return clean || 'Aluno';
  }

  function sanitizeColor(color) {
    return /^#[0-9a-fA-F]{6}$/.test(String(color || '')) ? color : '#0f766e';
  }

  function clampText(text, max) {
    return String(text || '').trim().slice(0, max || 300);
  }

  /*
   * Personagem personalizável. Só entram valores conhecidos/validados:
   * um colega malicioso não consegue mandar texto livre para virar
   * geometria, cor inválida ou tamanho absurdo no navegador dos outros.
   */
  var AVATAR_OPTIONS = {
    faceShape: ['oval', 'round', 'square', 'long'],
    hairStyle: ['short', 'buzz', 'curly', 'long', 'bun', 'ponytail', 'mohawk', 'bald'],
    facialHair: ['none', 'mustache', 'beard', 'goatee'],
    glasses: ['none', 'round', 'square', 'sunglasses'],
    bodyBase: ['neutral', 'male', 'female'],
    bodyType: ['slim', 'average', 'athletic', 'broad'],
    outfit: ['hoodie', 'tshirt', 'shirt', 'jacket', 'sweater'],
    pantsStyle: ['jeans', 'jogger', 'shorts'],
    shoeStyle: ['sneakers', 'boots', 'slipons'],
    accessory: ['backpack', 'none', 'cap', 'headphones', 'earrings']
  };

  var DEFAULT_AVATAR = {
    skinTone: '#c68863',
    faceShape: 'oval',
    eyeColor: '#3b2314',
    hairStyle: 'short',
    hairColor: '#241611',
    facialHair: 'none',
    glasses: 'none',
    bodyBase: 'neutral',
    bodyType: 'average',
    height: 1,
    outfit: 'hoodie',
    shirtColor: '#0f766e',
    pantsStyle: 'jeans',
    pantsColor: '#24344d',
    shoeStyle: 'sneakers',
    shoeColor: '#f8fafc',
    accessory: 'backpack',
    accessoryColor: '#134e4a',
    freckles: false
  };

  function pickOption(value, options, fallback) {
    return options.indexOf(value) !== -1 ? value : fallback;
  }

  function sanitizeAvatar(input, fallbackColor) {
    var raw = input && typeof input === 'object' ? input : {};
    var avatar = {};
    Object.keys(DEFAULT_AVATAR).forEach(function (key) {
      avatar[key] = DEFAULT_AVATAR[key];
    });
    if (fallbackColor) avatar.shirtColor = sanitizeColor(fallbackColor);
    avatar.skinTone = /^#[0-9a-fA-F]{6}$/.test(String(raw.skinTone || '')) ? raw.skinTone : avatar.skinTone;
    avatar.eyeColor = /^#[0-9a-fA-F]{6}$/.test(String(raw.eyeColor || '')) ? raw.eyeColor : avatar.eyeColor;
    avatar.hairColor = /^#[0-9a-fA-F]{6}$/.test(String(raw.hairColor || '')) ? raw.hairColor : avatar.hairColor;
    avatar.shirtColor = /^#[0-9a-fA-F]{6}$/.test(String(raw.shirtColor || '')) ? raw.shirtColor : avatar.shirtColor;
    avatar.pantsColor = /^#[0-9a-fA-F]{6}$/.test(String(raw.pantsColor || '')) ? raw.pantsColor : avatar.pantsColor;
    avatar.shoeColor = /^#[0-9a-fA-F]{6}$/.test(String(raw.shoeColor || '')) ? raw.shoeColor : avatar.shoeColor;
    avatar.accessoryColor = /^#[0-9a-fA-F]{6}$/.test(String(raw.accessoryColor || '')) ? raw.accessoryColor : avatar.accessoryColor;
    Object.keys(AVATAR_OPTIONS).forEach(function (key) {
      avatar[key] = pickOption(raw[key], AVATAR_OPTIONS[key], avatar[key]);
    });
    var height = Number(raw.height);
    avatar.height = isFinite(height) ? Math.max(0.9, Math.min(1.1, Math.round(height * 100) / 100)) : 1;
    avatar.freckles = raw.freckles === true;
    return avatar;
  }

  function randomAvatar(random) {
    var rand = typeof random === 'function' ? random : Math.random;
    function pick(list) { return list[Math.floor(rand() * list.length)]; }
    return sanitizeAvatar({
      skinTone: pick(['#ffe0bd', '#f2c49b', '#d99a68', '#a96b43', '#7c4a2d', '#5b3520']),
      faceShape: pick(AVATAR_OPTIONS.faceShape),
      eyeColor: pick(['#2b1a12', '#5b3a1e', '#2563eb', '#15803d', '#64748b']),
      hairStyle: pick(AVATAR_OPTIONS.hairStyle),
      hairColor: pick(['#17110d', '#3b2416', '#6b3f22', '#a16207', '#d6d3d1', '#7c3aed', '#db2777', '#2563eb']),
      facialHair: pick(['none', 'none', 'none', 'mustache', 'beard', 'goatee']),
      glasses: pick(['none', 'none', 'round', 'square', 'sunglasses']),
      bodyType: pick(AVATAR_OPTIONS.bodyType),
      height: 0.94 + rand() * 0.12,
      outfit: pick(AVATAR_OPTIONS.outfit),
      shirtColor: pick(['#0f766e', '#2563eb', '#db2777', '#d97706', '#7c3aed', '#dc2626', '#111827', '#f8fafc']),
      pantsStyle: pick(AVATAR_OPTIONS.pantsStyle),
      pantsColor: pick(['#24344d', '#111827', '#334155', '#365314', '#7c2d12', '#e7dcc8']),
      shoeStyle: pick(AVATAR_OPTIONS.shoeStyle),
      shoeColor: pick(['#f8fafc', '#111827', '#dc2626', '#2563eb', '#0f766e']),
      accessory: pick(AVATAR_OPTIONS.accessory),
      accessoryColor: pick(['#134e4a', '#1d4ed8', '#7c2d12', '#111827', '#db2777']),
      freckles: rand() < 0.25
    });
  }

  function isRoomFull(participantCount) {
    return participantCount >= MAX_PARTICIPANTS;
  }

  /*
   * Quem deve receber uma mensagem repassada pelo anfitrião:
   * todo mundo, menos quem enviou (quem enviou já mostrou na própria tela).
   */
  function relayRecipients(participantIds, senderId) {
    return participantIds.filter(function (id) { return id !== senderId; });
  }

  var TYPES = ['hello', 'welcome', 'presence', 'leave', 'pos', 'chat', 'board-stroke', 'board-clear', 'avatar-update', 'error'];

  function isValidMessage(msg) {
    return !!msg && typeof msg === 'object' && TYPES.indexOf(msg.type) !== -1;
  }

  var api = {
    CODE_ALPHABET: CODE_ALPHABET,
    CODE_LENGTH: CODE_LENGTH,
    MAX_PARTICIPANTS: MAX_PARTICIPANTS,
    PEER_PREFIX: PEER_PREFIX,
    TYPES: TYPES,
    generateCode: generateCode,
    normalizeCode: normalizeCode,
    isValidCode: isValidCode,
    peerIdForCode: peerIdForCode,
    sanitizeName: sanitizeName,
    sanitizeColor: sanitizeColor,
    AVATAR_OPTIONS: AVATAR_OPTIONS,
    DEFAULT_AVATAR: DEFAULT_AVATAR,
    sanitizeAvatar: sanitizeAvatar,
    randomAvatar: randomAvatar,
    clampText: clampText,
    isRoomFull: isRoomFull,
    relayRecipients: relayRecipients,
    isValidMessage: isValidMessage
  };

  global.ADSProtocol = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
