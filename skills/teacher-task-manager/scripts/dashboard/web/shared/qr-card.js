/* PHONE-LINK-SHARE-01 (owner 2026-12-18 「휴대폰 앱 보내기 만들어」): the picture of one 출결 신고 앱 link, moved unchanged from
   attendance.js (LINK-QR-ZIP-01) so the PC's 「QR 코드 내려받기」 and the teacher phone app's [보내기] make the same PNG.
   No screen state and no request; nothing is logged or stored (LINK-02).
   Loaded after shared/att-core.js (qrEncode) and before attendance.js. The phone's copy
   (services/central-chat-sender/public/teacher/shared/) is made by scripts/sync_phone_shared.py: change this file
   and run the script. */
(function () {
  'use strict';
  const { qrEncode } = window.TMAttCore;
  // LINK-QR-ZIP-01: one link as a PNG for printing or passing on, 600 px wide on white: the line that names whose link it
  // is, then the code with its quiet zone of 4 modules. Whole pixels for each module; base64 without the data: head.
  const fileSafe = text => String(text).replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '');
  async function png(url, line, font) {
    let mod;
    try { mod = qrEncode(url); } catch (err) { throw new Error('QR 코드를 만들지 못했어요.'); }
    const W = 600, HEAD = 84, n = mod.length, q = 4, unit = Math.floor(W / (n + q * 2)), side = unit * (n + q * 2), x0 = Math.floor((W - side) / 2);
    const fontOf = px => '700 ' + px + 'px ' + (font || 'sans-serif');
    try { await document.fonts.load(fontOf(30), line); } catch (_) { /* the system font draws the line */ }
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = HEAD + side + x0;
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = '#000'; g.textAlign = 'center'; g.textBaseline = 'middle';
    let px = 30;
    for (g.font = fontOf(px); px > 14 && g.measureText(line).width > W - 48; g.font = fontOf(px)) px -= 1;
    g.fillText(line, W / 2, HEAD / 2 + q * unit / 2);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (mod[y][x]) g.fillRect(x0 + (x + q) * unit, HEAD + (y + q) * unit, unit, unit);
    return canvas.toDataURL('image/png').split(',')[1];
  }
  window.TMQrCard = { png, fileSafe };
})();
