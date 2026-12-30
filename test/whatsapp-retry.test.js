const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.HALAQA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'halaqa-retry-'));
process.env.HALAQA_DISABLE_SCHEDULER = '1';
delete process.env.WHATSAPP_DRY_RUN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;
delete process.env.WHATSAPP_ACCESS_TOKEN;

const { db } = require('../src/db');
const notifications = require('../src/whatsapp-notifications');

test('failed delivery can be retried and duplicate queueing is idempotent', async () => {
  notifications.updateNotificationSettings({ send_from: '00:00', send_to: '23:59', student_enabled: true });
  const user = db.prepare(
    `INSERT INTO users (name, email, password_hash, role, phone) VALUES (?, ?, 'x', 'student', ?)`
  ).run('طالب', 'retry@test.local', '967700000099');
  const userId = Number(user.lastInsertRowid);
  db.prepare(`INSERT INTO notification_preferences (user_id, quiet_from, quiet_to) VALUES (?, '00:00', '00:00')`).run(userId);

  const first = notifications.queueWhatsAppDelivery({
    userId, role: 'student', title: 'اختبار', body: 'نص', category: 'general', idempotencyKey: 'retry-1',
  });
  const duplicate = notifications.queueWhatsAppDelivery({
    userId, role: 'student', title: 'اختبار', body: 'نص', category: 'general', idempotencyKey: 'retry-1',
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.delivery.id, first.delivery.id);
  await new Promise((resolve) => setTimeout(resolve, 50));
  let delivery = db.prepare(`SELECT * FROM whatsapp_deliveries WHERE id = ?`).get(first.delivery.id);
  assert.equal(delivery.status, 'failed');

  process.env.WHATSAPP_DRY_RUN = '1';
  delivery = await notifications.retryDelivery(delivery.id);
  assert.equal(delivery.status, 'sent');
  assert.ok(delivery.attempt_count >= 2);
});
