const test = require('node:test');
const assert = require('node:assert/strict');
process.env.HALAQA_DISABLE_SCHEDULER = '1';
const { normalizeWhatsAppPhone, nextAllowedSendAt, zonedWallClock } = require('../src/whatsapp-notifications');

test('Yemeni phone formats normalize to E.164', () => {
  assert.equal(normalizeWhatsAppPhone('777123456'), '967777123456');
  assert.equal(normalizeWhatsAppPhone('0777123456'), '967777123456');
  assert.equal(normalizeWhatsAppPhone('+967 0777 123 456'), '967777123456');
  assert.equal(normalizeWhatsAppPhone('00967777123456'), '967777123456');
});

test('send window uses Asia/Aden rather than Railway UTC', () => {
  const instant = new Date('2026-12-30T05:30:00Z'); // 08:30 in Aden
  assert.equal(zonedWallClock(instant).getHours(), 8);
  const settings = { delivery_mode: 'instant', send_from: '07:00', send_to: '22:00', daily_time: '20:00' };
  assert.equal(nextAllowedSendAt(settings, null, instant), null);
});
