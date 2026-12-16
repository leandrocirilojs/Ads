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

  var TYPES = ['hello', 'welcome', 'presence', 'leave', 'pos', 'chat', 'board-stroke', 'board-clear', 'error'];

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
    clampText: clampText,
    isRoomFull: isRoomFull,
    relayRecipients: relayRecipients,
    isValidMessage: isValidMessage
  };

  global.ADSProtocol = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
