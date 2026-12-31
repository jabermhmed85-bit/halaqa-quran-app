const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'halaqa-centers-test-'));
const port = 34572;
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

test('centers hierarchy, multi-student planning, daily follow-up and history', async () => {
  const teacher = await request('POST', '/auth/register', {
    name: 'المعلم', email: 'centers-teacher@test.local', password: 'secret1',
    role: 'teacher', phone: '967700000021',
  });
  const parent = await request('POST', '/auth/register', {
    name: 'ولي الأمر', email: 'centers-parent@test.local', password: 'secret1',
    role: 'parent', phone: '967700000022',
  });
  const otherParent = await request('POST', '/auth/register', {
    name: 'ولي آخر', email: 'centers-other@test.local', password: 'secret1',
    role: 'parent', phone: '967700000023',
  });
  const token = teacher.data.token;

  const centerA = await request('POST', '/centers', {
    name: 'مركز الصحابة لتعليم القرآن الكريم', location: 'عتق – الجول القبلي',
    is_default: true,
  }, token);
  const centerB = await request('POST', '/centers', {
    name: 'مركز النور', location: 'عتق',
  }, token);
  assert.equal(centerA.status, 201);
  assert.equal(centerB.status, 201);

  const circleA = await request('POST', '/circles', {
    name: 'حلقة زيد بن ثابت', center_id: centerA.data.id,
  }, token);
  const circleB = await request('POST', '/circles', {
    name: 'حلقة النور', center_id: centerB.data.id,
  }, token);
  assert.equal(circleA.data.center_id, centerA.data.id);
  assert.equal(circleB.data.center_id, centerB.data.id);

  const quadName = 'جابر محمد سالم سعيد الهبر';
  const studentA = await request('POST', '/students', {
    full_name: quadName, center_id: centerA.data.id, circle_id: circleA.data.id,
    parent_id: parent.data.user.id, guardian_name: 'ولي الأمر',
    guardian_phone: '967700000022',
  }, token);
  const studentA2 = await request('POST', '/students', {
    full_name: 'مجاهد سالم بن ناجي العولقي', center_id: centerA.data.id,
    circle_id: circleA.data.id, guardian_phone: '967700000024',
  }, token);
  const studentB = await request('POST', '/students', {
    full_name: 'طالب مركز النور الرباعي', center_id: centerB.data.id,
    circle_id: circleB.data.id, guardian_phone: '967700000025',
  }, token);
  assert.equal(studentA.data.full_name, quadName);
  assert.equal(studentA.data.center_name, 'مركز الصحابة لتعليم القرآن الكريم');

  const mismatch = await request('POST', '/students', {
    full_name: 'طالب ربط خاطئ', center_id: centerB.data.id, circle_id: circleA.data.id,
  }, token);
  assert.equal(mismatch.status, 400);

  const centers = await request('GET', '/centers', undefined, token);
  assert.equal(centers.data.find((center) => center.id === centerA.data.id).stats.student_count, 2);
  assert.equal(centers.data.find((center) => center.id === centerB.data.id).stats.student_count, 1);
  const parentCenters = await request('GET', '/centers', undefined, parent.data.token);
  assert.deepEqual(parentCenters.data.map((center) => center.id), [centerA.data.id]);

  const planning = await request('POST', '/planning', {
    title: 'تخطيط الحلقة الموحد',
    center_id: centerA.data.id,
    circle_id: circleA.data.id,
    hifz: {
      enabled: true, title: 'حفظ جزء عم', daily_target: 'وجه',
      surah_from: 'النبأ', surah_to: 'الناس',
      start_date: '2027-01-01', end_date: '2027-01-31',
      students: [
        { student_id: studentA.data.id, daily_target: 'وجهان' },
        { student_id: studentA2.data.id, daily_target: 'خمس آيات' },
      ],
    },
    revision: {
      enabled: true, title: 'مراجعة الملك', daily_target: 'وجه',
      surah_from: 'الملك', surah_to: 'المرسلات',
      start_date: '2027-01-01', end_date: '2027-01-31',
      students: [
        { student_id: studentA.data.id, daily_target: 'جزء كامل أسبوعيًا' },
        { student_id: studentA2.data.id, daily_target: 'وجهان' },
      ],
    },
    lesson: {
      enabled: true, title: 'أحكام النون الساكنة', objectives: 'إتقان الإظهار والإدغام',
      details: 'شرح وتطبيق من سورة النبأ', date: '2027-01-05',
      start_time: '16:00', end_time: '17:00', place: 'القاعة الرئيسية',
      target_count: 2, status: 'planned',
    },
    activity: {
      enabled: true, title: 'مسابقة الحلقة', objectives: 'التحفيز والمراجعة',
      details: 'أسئلة في جزء عم', date: '2027-01-12',
      start_time: '16:00', end_time: '17:30', place: 'المسجد',
      target_count: 2, status: 'planned',
    },
  }, token);
  assert.equal(planning.status, 201);
  assert.equal(planning.data.plan_ids.length, 4);
  assert.equal(planning.data.schedule_plan_ids.length, 2);
  assert.equal(
    planning.data.plans.find((plan) =>
      plan.student_id === studentA.data.id && plan.type === 'hifz').daily_target,
    'وجهان'
  );
  assert.equal(
    planning.data.plans.find((plan) =>
      plan.student_id === studentA2.data.id && plan.type === 'revision').daily_target,
    'وجهان'
  );
  assert.equal(planning.data.schedule_plans[0].center_id, centerA.data.id);
  assert.ok(planning.data.schedule_plans.some((plan) => plan.objectives.includes('إتقان')));

  const planningA = await request(
    'GET', `/planning?center_id=${centerA.data.id}&circle_id=${circleA.data.id}`, undefined, token);
  const planningB = await request(
    'GET', `/planning?center_id=${centerB.data.id}&circle_id=${circleB.data.id}`, undefined, token);
  assert.equal(planningA.data.groups.length, 1);
  assert.equal(planningB.data.groups.length, 0);
  assert.equal(planningB.data.plans.length, 0);

  const editedPlanning = await request('PUT', `/planning/${planning.data.planning_group_id}`, {
    title: 'تخطيط الحلقة الموحد المعدل',
    center_id: centerA.data.id,
    circle_id: circleA.data.id,
    hifz: {
      enabled: true, title: 'حفظ جزء عم', daily_target: 'وجه',
      surah_from: 'النبأ', surah_to: 'الناس',
      start_date: '2027-01-01', end_date: '2027-02-15',
      students: [
        { student_id: studentA.data.id, daily_target: 'ثلاثة أوجه' },
        { student_id: studentA2.data.id, daily_target: 'خمس آيات' },
      ],
    },
    revision: {
      enabled: true, title: 'مراجعة الملك', daily_target: 'وجه',
      surah_from: 'الملك', surah_to: 'المرسلات',
      start_date: '2027-01-01', end_date: '2027-02-15',
      students: [
        { student_id: studentA.data.id, daily_target: 'جزء كامل أسبوعيًا' },
        { student_id: studentA2.data.id, daily_target: 'وجهان' },
      ],
    },
    lesson: {
      enabled: true, title: 'أحكام النون الساكنة والتنوين',
      objectives: 'إتقان الإظهار والإدغام', details: 'شرح وتطبيق',
      date: '2027-01-06', start_time: '16:00', end_time: '17:00',
      place: 'القاعة الرئيسية', target_count: 2, status: 'planned',
    },
    activity: {
      enabled: true, title: 'مسابقة الحلقة', objectives: 'التحفيز',
      details: 'أسئلة في جزء عم', date: '2027-01-12',
      start_time: '16:00', end_time: '17:30', place: 'المسجد',
      target_count: 2, status: 'planned',
    },
  }, token);
  assert.equal(editedPlanning.status, 200);
  assert.equal(editedPlanning.data.groups[0].title, 'تخطيط الحلقة الموحد المعدل');
  assert.equal(
    editedPlanning.data.plans.find((plan) =>
      plan.student_id === studentA.data.id && plan.type === 'hifz').daily_target,
    'ثلاثة أوجه'
  );

  const dailyPayload = {
    center_id: centerA.data.id,
    circle_id: circleA.data.id,
    date: '2027-01-03',
    records: [
      {
        student_id: studentA.data.id,
        attendance_status: 'late',
        absence_reason: 'ازدحام الطريق',
        hifz: {
          status: 'done', amount: 'وجهان', surah_number: 78, surah_name: 'سورة النبأ',
          juz: 30, position: 'نهاية الوجه الثاني', ayah_from: 1, ayah_to: 20,
          grade: 'excellent', score: 98,
        },
        revision: {
          status: 'done', amount: 'وجه', surah_number: 67, surah_name: 'سورة الملك',
          juz: 29, position: 'آية 15', ayah_from: 1, ayah_to: 15,
          grade: 'very_good', score: 90,
        },
        notes: 'أداء ممتاز',
      },
      {
        student_id: studentA2.data.id,
        attendance_status: 'absent',
        absence_reason: 'مرض',
        hifz: { status: 'not_done' },
        revision: { status: 'not_done' },
        notes: 'يحتاج تعويض',
      },
    ],
  };
  const daily = await request('POST', '/daily-followup/bulk', dailyPayload, token);
  assert.equal(daily.status, 201);
  assert.equal(daily.data.saved, 2);
  const duplicateDaily = await request('POST', '/daily-followup/bulk', dailyPayload, token);
  assert.equal(duplicateDaily.data.saved, 0);
  assert.equal(duplicateDaily.data.unchanged, 2);

  const dailyView = await request(
    'GET',
    `/daily-followup?center_id=${centerA.data.id}&circle_id=${circleA.data.id}&date=2027-01-03`,
    undefined, token);
  assert.equal(dailyView.data.students.length, 2);
  assert.equal(dailyView.data.students[0].full_name, quadName);
  assert.equal(dailyView.data.summary.late, 1);
  assert.equal(dailyView.data.summary.absent, 1);
  assert.equal(dailyView.data.summary.hifz_done, 1);
  assert.equal(dailyView.data.students[0].followup.hifz.juz, 30);
  assert.equal(dailyView.data.students[0].active_plans.length, 2);

  const history = await request(
    'GET', `/students/${studentA.data.id}/followup-history`, undefined, parent.data.token);
  assert.equal(history.status, 200);
  assert.equal(history.data.student.full_name, quadName);
  assert.equal(history.data.history[0].attendance_status, 'late');
  assert.equal(history.data.history[0].hifz.status, 'done');
  assert.equal(history.data.history[0].revision.status, 'done');
  assert.equal(history.data.summary.hifz_done, 1);

  const followupId = history.data.history[0].id;
  const corrected = await request('PUT', `/daily-followup/${followupId}`, {
    attendance_status: 'present',
    absence_reason: '',
    hifz: {
      status: 'done', amount: 'وجهان', surah_number: 78, surah_name: 'سورة النبأ',
      juz: 30, position: 'نهاية الوجه الثاني', ayah_from: 1, ayah_to: 20,
      grade: 'excellent', score: 99,
    },
    revision: { status: 'not_done' },
    notes: 'تم تصحيح الحضور والمراجعة',
  }, token);
  assert.equal(corrected.status, 200);
  assert.equal(corrected.data.followup.attendance_status, 'present');
  assert.equal(corrected.data.followup.revision.status, 'not_done');

  const recitations = await request(
    'GET', `/recitations?student_id=${studentA.data.id}`, undefined, token);
  assert.equal(recitations.data.filter((row) => row.type === 'hifz').length, 1);
  assert.equal(recitations.data.filter((row) => row.type.startsWith('revision')).length, 0);

  const forbiddenHistory = await request(
    'GET', `/students/${studentA.data.id}/followup-history`, undefined, otherParent.data.token);
  assert.equal(forbiddenHistory.status, 403);
  const forbiddenWrite = await request('POST', '/daily-followup/bulk', dailyPayload, parent.data.token);
  assert.equal(forbiddenWrite.status, 403);
  const forbiddenCenter = await request('POST', '/centers', { name: 'مركز ممنوع' }, parent.data.token);
  assert.equal(forbiddenCenter.status, 403);

  const dashboardA = await request(
    'GET', `/dashboard?center_id=${centerA.data.id}&circle_id=${circleA.data.id}`, undefined, token);
  const dashboardB = await request(
    'GET', `/dashboard?center_id=${centerB.data.id}&circle_id=${circleB.data.id}`, undefined, token);
  assert.equal(dashboardA.data.kpis.studentCount, 2);
  assert.equal(dashboardB.data.kpis.studentCount, 1);
  assert.equal(dashboardA.data.planningSummary.active_plan_count, 4);
  assert.equal(dashboardB.data.planningSummary.active_plan_count, 0);

  const centerStats = await request('GET', `/centers/${centerA.data.id}/stats`, undefined, token);
  assert.equal(centerStats.data.stats.circle_count, 1);
  assert.equal(centerStats.data.stats.student_count, 2);
  assert.equal(centerStats.data.stats.followup_count, 2);
  assert.equal(centerStats.data.circles[0].student_count, 2);

  // Monthly report remains behaviorally unchanged and receives the full name.
  const monthly = await request(
    'GET', `/monthly-report?circle_id=${circleA.data.id}&month=2027-01`, undefined, token);
  assert.equal(monthly.status, 200);
  assert.equal(monthly.data.students[0].name, quadName);
  assert.equal(monthly.data.students[0].values.planFrom, 'النبأ');
  assert.equal(monthly.data.plans.lessons[0].cells[0], 'أحكام النون الساكنة والتنوين');
  const savedReport = await request('PUT', '/monthly-report', {
    circle_id: circleA.data.id, month: '2027-01',
    data: { best: quadName, [`s${studentA.data.id}.examHifz`]: '98' },
  }, token);
  assert.deepEqual(savedReport.data, { ok: true, correction: false });
  const correctedReport = await request('PUT', '/monthly-report', {
    circle_id: circleA.data.id, month: '2027-01',
    data: { best: quadName, [`s${studentA.data.id}.examHifz`]: '99' },
  }, token);
  assert.deepEqual(correctedReport.data, { ok: true, correction: true });

  const deliveries = await request('GET', '/whatsapp-deliveries?scope=all', undefined, token);
  const followupDeliveries = deliveries.data.deliveries
    .filter((item) => item.event_type === 'followup' && item.student_id === studentA.data.id);
  assert.equal(followupDeliveries.length, 1, 'duplicate daily save must not notify again');
  assert.ok(followupDeliveries[0].body.includes(quadName));
  assert.ok(deliveries.data.deliveries.some((item) =>
    item.event_type === 'followup_correction' && item.student_id === studentA.data.id));
  assert.ok(deliveries.data.deliveries.every((item) =>
    item.status === 'sent' && item.provider_message_id.startsWith('dry-run-')));

  // Static name/report guarantees.
  const css = fs.readFileSync(path.join(root, 'public/css/index.css'), 'utf8');
  assert.match(css, /\.student-full-name \{[^}]*white-space: nowrap;/s);
  assert.match(css, /\.monthly-sheet tbody td:nth-child\(2\) \{ white-space: nowrap; \}/);
  assert.match(css, /\.monthly-sheet th, \.monthly-sheet \.band \{\s*background: #e9f1dd;/);
});
