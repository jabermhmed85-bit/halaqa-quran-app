const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'halaqa-account-test-'));
const port = 34569;
const mockPort = 34570;
let server;
let mock;
let mockMode = 'success';
const mockRequests = [];

async function request(method, route, body, token) {
  const response = await fetch(`http://127.0.0.1:${port}/api${route}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

async function waitForHealth() {
  for (let i = 0; i < 50; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('server did not start');
}

test.before(async () => {
  mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      mockRequests.push(JSON.parse(body || '{}'));
      res.setHeader('content-type', 'application/json');
      if (mockMode === 'error') {
        res.statusCode = 400;
        res.end(JSON.stringify({
          error: {
            message: 'Recipient phone number not in allowed list',
            code: 131030,
            error_subcode: 2494010,
          },
        }));
      } else {
        res.end(JSON.stringify({ messages: [{ id: `mock-${mockRequests.length}` }] }));
      }
    });
  });
  await new Promise((resolve) => mock.listen(mockPort, '127.0.0.1', resolve));
  server = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HALAQA_DATA_DIR: dataDir,
      HALAQA_DISABLE_SCHEDULER: '1',
      WHATSAPP_DRY_RUN: '1',
      ACCOUNT_PHONE_VERIFICATION_DEBUG_CODE: '1',
      WHATSAPP_API_BASE_URL: `http://127.0.0.1:${mockPort}`,
      WHATSAPP_PHONE_NUMBER_ID: 'test-phone-id',
      WHATSAPP_ACCESS_TOKEN: 'test-token',
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'test-verify',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForHealth();
});

test.after(async () => {
  server?.kill('SIGTERM');
  await new Promise((resolve) => mock.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('account settings enforce ownership, verified phone, and secure password change', async () => {
  const teacher = await request('POST', '/auth/register', {
    name: 'المعلم', email: 'account-teacher@test.local', password: 'secret123', role: 'teacher', phone: '700000001',
  });
  const parent = await request('POST', '/auth/register', {
    name: 'ولي الأمر', email: 'account-parent@test.local', password: 'secret123', role: 'parent', phone: '700000002',
  });
  const studentUser = await request('POST', '/auth/register', {
    name: 'الطالب', email: 'account-student@test.local', password: 'secret123', role: 'student', phone: '700000003',
  });
  assert.equal(teacher.status, 201);

  const forbidden = await request('PUT', '/account/profile', {
    name: 'محاولة', email: 'account-parent@test.local', role: 'teacher', current_password: 'secret123',
  }, parent.data.token);
  assert.equal(forbidden.status, 403);
  const other = await request('PUT', '/account/profile', {
    id: teacher.data.user.id, name: 'محاولة', current_password: 'secret123',
  }, parent.data.token);
  assert.equal(other.status, 403);

  const profile = await request('PUT', '/account/profile', {
    name: 'ولي أمر الطالب', email: 'account-parent@test.local', current_password: 'secret123',
  }, parent.data.token);
  assert.equal(profile.status, 200);
  assert.equal(profile.data.account.role, 'parent');

  const directPhone = await request('PUT', '/notification-preferences', {
    phone: '700000099', whatsapp_enabled: true, consent_status: 'granted',
    quiet_from: '00:00', quiet_to: '00:00',
  }, parent.data.token);
  assert.equal(directPhone.status, 400);

  const requested = await request('POST', '/account/phone/request-verification', {
    phone: '700000099', current_password: 'secret123',
  }, parent.data.token);
  assert.equal(requested.status, 202);
  assert.equal(requested.data.phone, '967700000099', 'local Yemeni number normalized to E.164');
  assert.match(requested.data.debug_code, /^\d{6}$/);
  let account = (await request('GET', '/account', undefined, parent.data.token)).data.account;
  assert.equal(account.phone, '700000002', 'phone unchanged before verification');

  const wrong = await request('POST', '/account/phone/verify', {
    phone: '967700000099', code: requested.data.debug_code === '000000' ? '111111' : '000000',
  }, parent.data.token);
  assert.equal(wrong.status, 400);
  account = (await request('GET', '/account', undefined, parent.data.token)).data.account;
  assert.equal(account.phone, '700000002');

  const verified = await request('POST', '/account/phone/verify', {
    phone: '700000099', code: requested.data.debug_code,
  }, parent.data.token);
  assert.equal(verified.status, 200);
  assert.equal(verified.data.account.phone, '967700000099');
  assert.equal(verified.data.account.phone_verified, true);

  const wrongCurrent = await request('PUT', '/account/password', {
    current_password: 'wrong-password', new_password: 'new-secret123', confirm_password: 'new-secret123',
  }, parent.data.token);
  assert.equal(wrongCurrent.status, 401);
  const mismatch = await request('PUT', '/account/password', {
    current_password: 'secret123', new_password: 'new-secret123', confirm_password: 'different123',
  }, parent.data.token);
  assert.equal(mismatch.status, 400);
  assert.match(mismatch.data.error, /غير متطابقين/);
  const changed = await request('PUT', '/account/password', {
    current_password: 'secret123', new_password: 'new-secret123', confirm_password: 'new-secret123',
  }, parent.data.token);
  assert.equal(changed.status, 200);
  assert.equal((await request('POST', '/auth/login', {
    email: 'account-parent@test.local', password: 'secret123',
  })).status, 401);
  assert.equal((await request('POST', '/auth/login', {
    email: 'account-parent@test.local', password: 'new-secret123',
  })).status, 200);

  // WhatsApp delivery to parent/student after followup, plus teacher/admin announcement.
  await request('PUT', '/notification-settings', {
    enabled: true, parent_enabled: true, student_enabled: true, teacher_enabled: true, admin_enabled: true,
    delivery_mode: 'instant', send_from: '00:00', send_to: '23:59', aggregation_minutes: 0,
  }, teacher.data.token);
  for (const token of [parent.data.token, studentUser.data.token, teacher.data.token]) {
    await request('PUT', '/notification-preferences', {
      enabled_categories: 'attendance,followup,recitation,review,exam,report,admin,general',
      quiet_from: '00:00', quiet_to: '00:00', whatsapp_enabled: true, consent_status: 'granted',
    }, token);
  }
  const circle = await request('POST', '/circles', { name: 'حلقة الحساب' }, teacher.data.token);
  const student = await request('POST', '/students', {
    full_name: 'طالب الحساب', circle_id: circle.data.id,
    parent_id: parent.data.user.id, user_id: studentUser.data.user.id,
    guardian_name: 'ولي أمر الطالب', guardian_phone: '700000099',
  }, teacher.data.token);
  const payload = {
    student_id: student.data.id, date: '2026-12-30', attendance_status: 'present',
    hifz: { status: 'done', surah_number: 78, surah_name: 'النبأ', ayah_from: 1, ayah_to: 5, grade: 'excellent', score: 95 },
    revision: { status: 'done', surah_number: 67, surah_name: 'الملك', ayah_from: 1, ayah_to: 3, grade: 'very_good', score: 90 },
    idempotency_key: 'account-followup-1',
  };
  assert.equal((await request('POST', '/followups', payload, teacher.data.token)).status, 201);
  assert.equal((await request('POST', '/followups', payload, teacher.data.token)).data.duplicate, true);
  await request('POST', '/notifications/send', {
    audience: 'teachers', title: 'تنبيه معلمين', body: 'اختبار واتساب للمعلم والإدارة', category: 'admin',
  }, teacher.data.token);

  let deliveries = (await request('GET', '/whatsapp-deliveries', undefined, teacher.data.token)).data.deliveries;
  assert.equal(deliveries.filter((d) => d.event_type === 'followup').length, 2, 'no duplicate followup messages');
  assert.ok(deliveries.some((d) => d.recipient_role === 'parent' && d.recipient_phone === '967700000099' && d.status === 'sent' && d.accepted_at));
  assert.ok(deliveries.some((d) => d.recipient_role === 'student' && d.recipient_phone === '967700000003' && d.status === 'sent'));
  assert.ok(deliveries.some((d) => ['teacher', 'admin'].includes(d.recipient_role) && d.recipient_phone === '967700000001' && d.status === 'sent'));

  const broadcast = { audience: 'general', title: 'رسالة للجميع', body: 'اختبار إرسال جماعي', category: 'general', idempotency_key: 'broadcast-test-1' };
  const firstBroadcast = await request('POST', '/notifications/send', broadcast, teacher.data.token);
  const duplicateBroadcast = await request('POST', '/notifications/send', broadcast, teacher.data.token);
  assert.equal(firstBroadcast.data.queued, 3);
  assert.equal(duplicateBroadcast.data.queued, 0);
  deliveries = (await request('GET', '/whatsapp-deliveries', undefined, teacher.data.token)).data.deliveries;
  assert.equal(deliveries.filter((d) => d.title === 'رسالة للجميع').length, 3);

  const diagnostics = await request('GET', '/whatsapp-diagnostics', undefined, teacher.data.token);
  assert.equal(diagnostics.status, 200);
  assert.equal(diagnostics.data.api_configured, true);
  assert.equal(diagnostics.data.access_token_configured, true);
  assert.equal(diagnostics.data.settings.student_enabled, true);
  assert.equal((await request('GET', '/whatsapp-diagnostics', undefined, parent.data.token)).status, 403);

  // Failure reason/code is recorded through a local Meta mock, never a real recipient.
  // A second server would be needed to toggle dry-run; instead verify webhook failure recording.
  const sent = deliveries.find((d) => d.provider_message_id);
  await request('POST', '/whatsapp/webhook', {
    entry: [{ changes: [{ value: { statuses: [{
      id: sent.provider_message_id, status: 'failed',
      errors: [{ code: 131030, error_subcode: 2494010, title: 'Recipient phone number not in allowed list' }],
    }] } }] }],
  });
  deliveries = (await request('GET', '/whatsapp-deliveries', undefined, teacher.data.token)).data.deliveries;
  const failed = deliveries.find((d) => d.id === sent.id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.provider_error_code, '131030');
  assert.equal(failed.provider_error_subcode, '2494010');
  assert.ok(failed.failed_at);
  const retried = await request('POST', `/whatsapp-deliveries/${failed.id}/retry`, {}, teacher.data.token);
  assert.equal(retried.data.status, 'sent');

  // Restart against the local Meta mock with dry-run off: the API rejection itself
  // must be recorded with Meta's error code. No real WhatsApp recipient is contacted.
  server.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 300));
  mockMode = 'error';
  server = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'server.js'], {
    cwd: root,
    env: {
      ...process.env, PORT: String(port), HALAQA_DATA_DIR: dataDir,
      HALAQA_DISABLE_SCHEDULER: '1', WHATSAPP_DRY_RUN: '0',
      WHATSAPP_API_BASE_URL: `http://127.0.0.1:${mockPort}`,
      WHATSAPP_PHONE_NUMBER_ID: 'test-phone-id', WHATSAPP_ACCESS_TOKEN: 'test-token',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForHealth();
  const teacherLogin = await request('POST', '/auth/login', {
    email: 'account-teacher@test.local', password: 'secret123',
  });
  await request('POST', '/notifications/send', {
    audience: 'teachers', title: 'اختبار فشل', body: 'محاكاة رفض Meta', category: 'admin',
  }, teacherLogin.data.token);
  await new Promise((resolve) => setTimeout(resolve, 300));
  deliveries = (await request('GET', '/whatsapp-deliveries', undefined, teacherLogin.data.token)).data.deliveries;
  const apiFailed = deliveries.find((d) => d.title === 'اختبار فشل');
  assert.equal(apiFailed.status, 'failed');
  assert.equal(apiFailed.provider_error_code, '131030');
  assert.match(apiFailed.error_message, /allowed list/);
  assert.ok(mockRequests.length >= 1);
});
