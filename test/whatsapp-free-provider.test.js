const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

process.env.HALAQA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'halaqa-free-provider-'));
process.env.HALAQA_DISABLE_SCHEDULER = '1';
delete process.env.WHATSAPP_DRY_RUN;
process.env.WHATSAPP_PROVIDER = 'unlimited';
process.env.UM_API_KEY = 'test-um-key';

const { db } = require('../src/db');
const notifications = require('../src/whatsapp-notifications');

test('free Unlimited Messaging provider sends notifications and verification codes', async (t) => {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      requests.push({ url: req.url, authorization: req.headers.authorization, body: JSON.parse(body) });
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: `um-${requests.length}`,
        status: 'PENDING',
        messages: [{ id: `um-message-${requests.length}`, status: 'PENDING' }],
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  process.env.UM_API_BASE_URL = `http://127.0.0.1:${server.address().port}`;

  const queued = notifications.queueWhatsAppDelivery({
    phone: '738154590',
    recipientName: 'ولي أمر',
    role: 'parent',
    title: 'متابعة اليوم',
    body: 'حضر الطالب وأتم الحفظ.',
    category: 'followup',
    idempotencyKey: 'free-provider-1',
  });
  let delivery;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    delivery = db.prepare(`SELECT * FROM whatsapp_deliveries WHERE id = ?`).get(queued.delivery.id);
    if (delivery.status !== 'queued') break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(delivery.status, 'sent');
  assert.equal(delivery.provider_message_id, 'um-message-1');
  assert.equal(requests[0].url, '/message');
  assert.equal(requests[0].authorization, 'Bearer test-um-key');
  assert.equal(requests[0].body.recipient, '+967738154590');
  assert.match(requests[0].body.text, /متابعة اليوم/);

  const verification = await notifications.sendWhatsAppVerificationCode('738154590', '123456');
  assert.equal(verification.providerMessageId, 'um-message-2');
  assert.match(requests[1].body.text, /123456/);
  assert.equal(notifications.whatsappProvider(), 'unlimited');
  assert.equal(notifications.whatsappApiConfigured(), true);
});
