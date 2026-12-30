const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'halaqa-test-'));
const port = 34567;
let server;

async function request(method, route, body, token, headers = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/api${route}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('server did not start');
}

test.before(async () => {
  server = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HALAQA_DATA_DIR: dataDir,
      HALAQA_DISABLE_SCHEDULER: '1',
      WHATSAPP_DRY_RUN: '1',
      WHATSAPP_PHONE_NUMBER_ID: 'test-phone-id',
      WHATSAPP_ACCESS_TOKEN: 'test-token',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForHealth();
});

test.after(() => {
  server?.kill('SIGTERM');
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('smart WhatsApp notifications: grouping, idempotency, correction, opt-out, retry', async () => {
  const teacher = await request('POST', '/auth/register', {
    name: 'المعلم', email: 'teacher@test.local', password: 'secret1', role: 'teacher', phone: '967700000001',
  });
  assert.equal(teacher.status, 201);
  const parent = await request('POST', '/auth/register', {
    name: 'ولي الأمر', email: 'parent@test.local', password: 'secret1', role: 'parent', phone: '967700000002',
  });
  const studentUser = await request('POST', '/auth/register', {
    name: 'الطالب', email: 'student@test.local', password: 'secret1', role: 'student', phone: '967700000003',
  });
  const token = teacher.data.token;

  // Allow sending at any test hour and explicitly enable the student copy.
  const settings = await request('PUT', '/notification-settings', {
    enabled: true,
    parent_enabled: true,
    student_enabled: true,
    teacher_enabled: true,
    admin_enabled: true,
    delivery_mode: 'instant',
    send_from: '00:00',
    send_to: '23:59',
    aggregation_minutes: 0,
  }, token);
  assert.equal(settings.status, 200);
  await request('PUT', '/notification-preferences', {
    enabled_categories: 'attendance,followup,recitation,review,exam,report,admin,general',
    quiet_from: '00:00',
    quiet_to: '00:00',
    whatsapp_enabled: true,
    consent_status: 'granted',
  }, parent.data.token);
  await request('PUT', '/notification-preferences', {
    enabled_categories: 'attendance,followup,recitation,review,exam,report,admin,general',
    quiet_from: '00:00',
    quiet_to: '00:00',
    whatsapp_enabled: true,
    consent_status: 'granted',
  }, studentUser.data.token);

  const circle = await request('POST', '/circles', { name: 'حلقة الاختبار' }, token);
  assert.equal(circle.status, 201);
  const student = await request('POST', '/students', {
    full_name: 'طالب الاختبار',
    circle_id: circle.data.id,
    parent_id: parent.data.user.id,
    user_id: studentUser.data.user.id,
    guardian_name: 'ولي الأمر',
    guardian_phone: '967700000002',
  }, token);
  assert.equal(student.status, 201);
  const studentId = student.data.id;

  const payload = {
    student_id: studentId,
    date: '2026-12-30',
    attendance_status: 'present',
    hifz: { status: 'done', surah_number: 78, surah_name: 'النبأ', ayah_from: 1, ayah_to: 10, grade: 'excellent', score: 98 },
    revision: { status: 'done', surah_number: 67, surah_name: 'الملك', ayah_from: 1, ayah_to: 5, grade: 'very_good', score: 90 },
    notes: 'أداء طيب',
    idempotency_key: 'followup-test-1',
  };
  const first = await request('POST', '/followups', payload, token);
  assert.equal(first.status, 201);
  const duplicate = await request('POST', '/followups', payload, token);
  assert.equal(duplicate.data.duplicate, true);

  let deliveries = (await request('GET', '/whatsapp-deliveries', undefined, token)).data.deliveries;
  const followups = deliveries.filter((item) => item.event_type === 'followup');
  assert.equal(followups.length, 2, 'one grouped message for parent and one for student');
  assert.ok(followups.every((item) => item.body.includes('الحضور: حاضر') && item.body.includes('الحفظ الجديد') && item.body.includes('مقدار المراجعة')));
  assert.ok(followups.every((item) => item.status === 'sent' && item.provider_message_id.startsWith('dry-run-')));

  const corrected = await request('POST', '/followups', {
    ...payload,
    attendance_status: 'late',
    idempotency_key: 'followup-test-2',
  }, token);
  assert.equal(corrected.data.correction, true);
  deliveries = (await request('GET', '/whatsapp-deliveries', undefined, token)).data.deliveries;
  assert.equal(deliveries.filter((item) => item.event_type === 'followup_correction').length, 2);

  // Parent opts out; the next attendance event is logged as skipped, not sent.
  await request('PUT', `/whatsapp-recipients/${parent.data.user.id}`, {
    phone: '967700000002', whatsapp_enabled: false, consent_status: 'denied',
  }, token);
  await request('POST', '/attendance/bulk', {
    date: '2026-12-29',
    records: [{ student_id: studentId, circle_id: circle.data.id, status: 'absent', note: '' }],
  }, token);
  deliveries = (await request('GET', '/whatsapp-deliveries', undefined, token)).data.deliveries;
  const skippedParent = deliveries.find((item) => item.user_id === parent.data.user.id && item.event_type === 'attendance');
  assert.equal(skippedParent.status, 'skipped');

  // Exam result correction sends one corrected detailed message to the student.
  const exam = await request('POST', '/exams', {
    circle_id: circle.data.id, title: 'اختبار جزء عم', scope: 'النبأ', exam_date: '2026-12-30',
  }, token);
  await request('POST', `/exams/${exam.data.id}/results`, {
    student_id: studentId, hifz: 90, tilawah: 91, ahkam: 92, discipline: 93,
  }, token);
  await request('POST', `/exams/${exam.data.id}/results`, {
    student_id: studentId, hifz: 95, tilawah: 91, ahkam: 92, discipline: 93,
  }, token);
  deliveries = (await request('GET', '/whatsapp-deliveries', undefined, token)).data.deliveries;
  const examCorrection = deliveries.filter((item) => item.event_type === 'exam_result_correction');
  assert.ok(examCorrection.some((item) => item.body.includes('الحفظ: 95') && item.body.includes('المجموع: 371')));

  // Inbound STOP opts the student out through the webhook.
  await request('POST', '/whatsapp/webhook', {
    entry: [{ changes: [{ value: { messages: [{ from: '967700000003', text: { body: 'إيقاف' } }] } }] }],
  });
  const studentPrefs = await request('GET', '/notification-preferences', undefined, studentUser.data.token);
  assert.equal(studentPrefs.data.whatsapp_enabled, false);
  assert.equal(studentPrefs.data.consent_status, 'denied');

  // Retry endpoint is wired and returns the delivery (dry-run sends it).
  const failed = deliveries.find((item) => item.status === 'failed');
  if (failed) {
    const retried = await request('POST', `/whatsapp-deliveries/${failed.id}/retry`, {}, token);
    assert.equal(retried.status, 200);
    assert.equal(retried.data.status, 'sent');
  }
});
