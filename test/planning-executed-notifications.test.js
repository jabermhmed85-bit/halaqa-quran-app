const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'halaqa-planning-test-'));
const port = 34571;
let server;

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
      WHATSAPP_PROVIDER: 'unlimited',
      UM_API_KEY: 'test-only',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForHealth();
});

test.after(() => {
  server?.kill('SIGTERM');
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('unified planning, executed tracking, dedupe and read state', async () => {
  const teacher = await request('POST', '/auth/register', {
    name: 'المعلم', email: 'planning-teacher@test.local', password: 'secret1',
    role: 'teacher', phone: '967700000011',
  });
  const parent = await request('POST', '/auth/register', {
    name: 'ولي الأمر', email: 'planning-parent@test.local', password: 'secret1',
    role: 'parent', phone: '967700000012',
  });
  const studentUser = await request('POST', '/auth/register', {
    name: 'الطالب', email: 'planning-student@test.local', password: 'secret1',
    role: 'student', phone: '967700000013',
  });
  const token = teacher.data.token;
  const circle = await request('POST', '/circles', { name: 'حلقة زيد بن ثابت' }, token);
  const student = await request('POST', '/students', {
    full_name: 'طالب التخطيط',
    circle_id: circle.data.id,
    parent_id: parent.data.user.id,
    user_id: studentUser.data.user.id,
    guardian_name: 'ولي الأمر',
    guardian_phone: '967700000012',
  }, token);

  const created = await request('POST', '/planning', {
    title: 'تخطيط الشهر',
    student_id: student.data.id,
    circle_id: circle.data.id,
    hifz: {
      enabled: true, title: 'حفظ النبأ', daily_target: 'خمس آيات',
      surah_from: 'النبأ', surah_to: 'النازعات',
      start_date: '2027-01-01', end_date: '2027-01-31', notes: 'تسميع يومي',
    },
    revision: {
      enabled: true, title: 'مراجعة الملك', daily_target: 'وجه',
      surah_from: 'الملك', surah_to: 'المرسلات',
      start_date: '2027-01-01', end_date: '2027-01-31', notes: 'تثبيت',
    },
    lesson: {
      enabled: true, title: 'درس أحكام النون', date: '2027-01-05',
      place: 'القاعة الرئيسية', target_count: 20, status: 'planned', notes: 'إظهار وإدغام',
    },
    activity: {
      enabled: true, title: 'مسابقة الحلقة', date: '2027-01-12',
      place: 'المسجد', target_count: 20, status: 'planned', notes: 'جوائز رمزية',
    },
  }, token);
  assert.equal(created.status, 201);
  assert.equal(created.data.plan_ids.length, 2);
  assert.equal(created.data.schedule_plan_ids.length, 2);
  assert.equal(created.data.summary.hifz, 1);
  assert.equal(created.data.summary.revision, 1);
  assert.equal(created.data.summary.lessons, 1);
  assert.equal(created.data.summary.activities, 1);
  assert.ok(created.data.plans.every((plan) => plan.planning_group_id === created.data.planning_group_id));
  assert.ok(created.data.schedule_plans.every((plan) => plan.planning_group_id === created.data.planning_group_id));

  // One combined planning notification per recipient, not four duplicates.
  const parentUnread = await request('GET', '/notifications?state=unread&important=1', undefined, parent.data.token);
  const planningMessages = parentUnread.data.filter((item) => item.title === 'خطة جديدة في التخطيط');
  assert.equal(planningMessages.length, 1);
  assert.match(planningMessages[0].body, /الحفظ:/);
  assert.match(planningMessages[0].body, /المراجعة:/);
  assert.match(planningMessages[0].body, /الدرس:/);
  assert.match(planningMessages[0].body, /النشاط:/);

  // Reading removes it from unread and keeps it in read history.
  const read = await request('POST', `/notifications/${planningMessages[0].id}/read`, {}, parent.data.token);
  assert.equal(read.status, 200);
  const parentUnreadAfter = await request('GET', '/notifications?state=unread&important=1', undefined, parent.data.token);
  assert.equal(parentUnreadAfter.data.some((item) => item.id === planningMessages[0].id), false);
  const parentRead = await request('GET', '/notifications?state=read', undefined, parent.data.token);
  assert.equal(parentRead.data.some((item) => item.id === planningMessages[0].id && item.is_read === 1), true);

  // Broadcast retry with the same stable key is deduplicated.
  const broadcast = {
    audience: 'teachers', title: 'تنبيه مهم', body: 'اجتماع الحلقة غدًا',
    category: 'admin', idempotency_key: 'stable-broadcast-test',
  };
  const firstBroadcast = await request('POST', '/notifications/send', broadcast, token);
  const secondBroadcast = await request('POST', '/notifications/send', broadcast, token);
  assert.equal(firstBroadcast.data.queued, 1);
  assert.equal(secondBroadcast.data.queued, 0);
  assert.equal(secondBroadcast.data.skipped, 1);
  const teacherUnread = await request('GET', '/notifications?state=unread&important=1', undefined, token);
  assert.equal(teacherUnread.data.filter((item) => item.title === 'تنبيه مهم').length, 1);

  // Executed uses the same schedule record: no re-entry, linked to planning.
  const lessonId = created.data.schedule_plan_ids[0];
  const lesson = created.data.schedule_plans.find((item) => item.id === lessonId);
  const executedUpdate = await request('PUT', `/schedule-plans/${lessonId}`, {
    ...lesson,
    status: 'done',
    participants_count: 18,
    executed_at: '2027-01-05 00:00:00',
    notes: 'نُفذ كاملًا',
  }, token);
  assert.equal(executedUpdate.status, 200);
  assert.equal(executedUpdate.data.status, 'done');
  assert.equal(executedUpdate.data.executed_at, '2027-01-05 00:00:00');

  const executed = await request('GET', '/executed', undefined, token);
  assert.equal(executed.status, 200);
  assert.equal(executed.data.summary.total, 2);
  assert.equal(executed.data.summary.done, 1);
  assert.equal(executed.data.summary.planned, 1);
  assert.equal(executed.data.summary.completion_percent, 50);
  const executedLesson = executed.data.items.find((item) => item.id === lessonId);
  assert.equal(executedLesson.planning_title, 'تخطيط الشهر');
  assert.equal(executedLesson.participation_percent, 90);

  // Status-only execution updates do not create correction notifications.
  const deliveries = await request('GET', '/whatsapp-deliveries?scope=all', undefined, token);
  assert.equal(
    deliveries.data.deliveries.filter((item) => item.event_type === 'schedule_correction').length,
    0
  );

  // Monthly report behavior is frozen: same derived fields, lesson/activity
  // cells, save, correction flag and report notifications as before.
  const monthly = await request(
    'GET',
    `/monthly-report?circle_id=${circle.data.id}&month=2027-01`,
    undefined,
    token
  );
  assert.equal(monthly.status, 200);
  assert.equal(monthly.data.students[0].values.planFrom, 'النبأ');
  assert.equal(monthly.data.students[0].values.planTo, 'النازعات');
  assert.equal(monthly.data.students[0].values.planReview, 'الملك الى المرسلات');
  assert.equal(monthly.data.plans.lessons[0].cells[0], 'درس أحكام النون');
  assert.equal(monthly.data.plans.lessons[0].cells[2], '2027-01-05');
  assert.equal(monthly.data.plans.activities[0].cells[4], 'مسابقة الحلقة');
  const savedReport = await request('PUT', '/monthly-report', {
    circle_id: circle.data.id,
    month: '2027-01',
    data: { best: 'طالب التخطيط', [`s${student.data.id}.examHifz`]: '95' },
  }, token);
  assert.deepEqual(savedReport.data, { ok: true, correction: false });
  const correctedReport = await request('PUT', '/monthly-report', {
    circle_id: circle.data.id,
    month: '2027-01',
    data: { best: 'طالب التخطيط', [`s${student.data.id}.examHifz`]: '96' },
  }, token);
  assert.deepEqual(correctedReport.data, { ok: true, correction: true });
  const monthlyAfter = await request(
    'GET',
    `/monthly-report?circle_id=${circle.data.id}&month=2027-01`,
    undefined,
    token
  );
  assert.equal(monthlyAfter.data.saved.best, 'طالب التخطيط');
  assert.equal(monthlyAfter.data.saved[`s${student.data.id}.examHifz`], '96');
  const reportDeliveries = await request('GET', '/whatsapp-deliveries?scope=all', undefined, token);
  assert.ok(reportDeliveries.data.deliveries.some((item) => item.event_type === 'report'));
  assert.ok(reportDeliveries.data.deliveries.some((item) => item.event_type === 'report_correction'));

  // Permissions remain intact.
  const forbiddenExecuted = await request('GET', '/executed', undefined, parent.data.token);
  assert.equal(forbiddenExecuted.status, 403);
  const parentPlanning = await request('GET', '/planning', undefined, parent.data.token);
  assert.equal(parentPlanning.data.plans.length, 2);
  assert.equal(parentPlanning.data.schedule_plans.length, 0);
});
