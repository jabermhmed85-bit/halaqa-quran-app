const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const root = path.join(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'halaqa-daily-flow-test-'));
const port = 34573;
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
  for (let attempt = 0; attempt < 60; attempt += 1) {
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
      UM_API_KEY: 'test-key',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForHealth();
});

test.after(() => {
  server?.kill('SIGTERM');
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function part(status, amount = 'وجه واحد') {
  return status === 'done'
    ? {
        status, amount, surah_number: 78, surah_name: 'سورة النبأ', juz: 30,
        position: 'نهاية الوجه', ayah_from: 1, ayah_to: 20,
        grade: 'excellent', score: 96,
      }
    : { status };
}

test('sequential daily flow data, streak alerts, statistics and student profile', async () => {
  const teacher = await request('POST', '/auth/register', {
    name: 'المعلم الأساسي', email: 'flow-teacher@test.local', password: 'secret1',
    role: 'teacher', phone: '967700000031',
  });
  const secondTeacher = await request('POST', '/auth/register', {
    name: 'المعلم البديل', email: 'flow-teacher2@test.local', password: 'secret1',
    role: 'teacher', phone: '967700000036',
  });
  const parent = await request('POST', '/auth/register', {
    name: 'ولي الأمر', email: 'flow-parent@test.local', password: 'secret1',
    role: 'parent', phone: '967700000032',
  });
  const studentUser = await request('POST', '/auth/register', {
    name: 'الطالب الأول', email: 'flow-student@test.local', password: 'secret1',
    role: 'student', phone: '967700000033',
  });
  const otherParent = await request('POST', '/auth/register', {
    name: 'ولي آخر', email: 'flow-other@test.local', password: 'secret1',
    role: 'parent', phone: '967700000034',
  });
  const token = teacher.data.token;
  assert.equal(teacher.status, 201);

  const center = await request('POST', '/centers', {
    name: 'مركز الصحابة لتعليم القرآن الكريم', location: 'عتق – الجول القبلي', is_default: true,
  }, token);
  const circle = await request('POST', '/circles', {
    name: 'حلقة زيد بن ثابت', center_id: center.data.id, teacher_id: teacher.data.user.id,
  }, token);
  assert.equal(circle.data.teacher_name, 'المعلم الأساسي');

  const quadName = 'جابر محمد سالم سعيد الهبر';
  const studentA = await request('POST', '/students', {
    full_name: quadName,
    center_id: center.data.id,
    circle_id: circle.data.id,
    parent_id: parent.data.user.id,
    user_id: studentUser.data.user.id,
    birth_date: '2014-01-10',
    residence: 'حي الجول القبلي',
    area: 'الجول القبلي',
    student_phone: '967700000033',
    school_name: 'مدرسة النور',
    school_grade: 'السادس',
    school_stage: 'ابتدائية',
    joined_at: '2026-09-01',
    guardian_name: 'ولي الأمر',
    guardian_phone: '967700000032',
    guardian_relation: 'أب',
  }, token);
  assert.equal(studentA.status, 201);
  assert.equal(studentA.data.teacher_name, 'المعلم الأساسي');
  assert.equal(studentA.data.school_name, 'مدرسة النور');
  assert.equal(studentA.data.guardian_relation, 'أب');
  assert.ok(studentA.data.age >= 11);

  // Quick add remains name-only; optional profile fields can be completed later.
  const studentB = await request('POST', '/students', { full_name: 'مجاهد سالم بن ناجي العولقي' }, token);
  assert.equal(studentB.status, 201);
  assert.equal(studentB.data.age, 12);
  const editedB = await request('PUT', `/students/${studentB.data.id}`, {
    center_id: center.data.id,
    circle_id: circle.data.id,
    birth_date: '2013-06-15',
    residence: 'عتق',
    area: 'حي السوق',
    school_name: 'مدرسة الهدى',
    school_grade: 'السابع',
    school_stage: 'متوسطة',
    joined_at: '2026-10-01',
    guardian_name: 'سالم بن ناجي',
    guardian_phone: '967700000035',
    guardian_relation: 'أب',
  }, token);
  assert.equal(editedB.data.teacher_name, 'المعلم الأساسي');
  assert.equal(editedB.data.area, 'حي السوق');

  const studentC = await request('POST', '/students', {
    full_name: 'طالب ثالث رباعي الاسم', center_id: center.data.id,
    circle_id: circle.data.id, guardian_phone: '967700000037',
  }, token);
  const studentD = await request('POST', '/students', {
    full_name: 'طالب رابع رباعي الاسم', center_id: center.data.id,
    circle_id: circle.data.id, guardian_phone: '967700000038',
  }, token);

  const planning = await request('POST', '/planning', {
    title: 'تخطيط يوم المتابعة',
    center_id: center.data.id,
    circle_id: circle.data.id,
    hifz: {
      enabled: true, title: 'حفظ النبأ', daily_target: 'وجه', surah_from: 'النبأ',
      surah_to: 'الناس', start_date: '2027-01-01', end_date: '2027-01-31',
      students: [{ student_id: studentA.data.id, daily_target: 'وجهان' }],
    },
    revision: {
      enabled: true, title: 'مراجعة الملك', daily_target: 'وجه', surah_from: 'الملك',
      surah_to: 'المرسلات', start_date: '2027-01-01', end_date: '2027-01-31',
      students: [{ student_id: studentA.data.id, daily_target: 'وجه' }],
    },
    lesson: {
      enabled: true, title: 'أحكام النون الساكنة', date: '2027-01-05',
      start_time: '16:00', end_time: '17:00', place: 'المسجد', target_count: 4, status: 'planned',
    },
    activity: {
      enabled: true, title: 'مسابقة جزء عم', date: '2027-01-05',
      start_time: '17:00', end_time: '17:30', place: 'المسجد', target_count: 4, status: 'planned',
    },
  }, token);
  assert.equal(planning.status, 201);
  const lessonPlan = planning.data.schedule_plans.find((plan) => plan.kind === 'lesson');
  const activityPlan = planning.data.schedule_plans.find((plan) => plan.kind === 'activity');

  const presentPayload = {
    center_id: center.data.id, circle_id: circle.data.id, date: '2027-01-05',
    records: [{
      student_id: studentA.data.id,
      attendance_status: 'present',
      hifz: part('done', 'وجهان'),
      revision: part('done', 'وجه'),
      performance_level: 'excellent',
      today_schedule: {
        lesson: { exists: true, schedule_plan_id: lessonPlan.id, title: lessonPlan.title },
        activity: { exists: true, schedule_plan_id: activityPlan.id, title: activityPlan.title },
      },
      notes: 'أداء ممتاز',
    }],
  };
  const present = await request('POST', '/daily-followup/bulk', presentPayload, token);
  assert.equal(present.status, 201);
  assert.equal(present.data.results[0].notifications.length, 2, 'parent and student only, guardian phone deduped');
  assert.ok(present.data.results[0].notifications.every((item) => item.status === 'sent'));

  const duplicate = await request('POST', '/daily-followup/bulk', presentPayload, token);
  assert.equal(duplicate.data.unchanged, 1);
  assert.equal(duplicate.data.results[0].notified, false);

  const noteOnlyPayload = structuredClone(presentPayload);
  noteOnlyPayload.records[0].notes = 'ملاحظة معدلة فقط';
  const noteOnly = await request('POST', '/daily-followup/bulk', noteOnlyPayload, token);
  assert.equal(noteOnly.data.results[0].substantive_changed, false);
  assert.equal(noteOnly.data.results[0].notified, false);

  const substantivePayload = structuredClone(noteOnlyPayload);
  substantivePayload.records[0].revision = part('not_done');
  const substantive = await request('POST', '/daily-followup/bulk', substantivePayload, token);
  assert.equal(substantive.data.results[0].substantive_changed, true);
  assert.equal(substantive.data.results[0].notifications.length, 2);

  // Late with details and a custom activity; a second student confirming the
  // same custom activity must link to the same executed record.
  const late = await request('POST', '/daily-followup/bulk', {
    center_id: center.data.id, circle_id: circle.data.id, date: '2027-01-05',
    records: [{
      student_id: studentB.data.id, attendance_status: 'late', absence_reason: 'ازدحام',
      hifz: part('done', 'خمس آيات'), revision: part('not_done'),
      performance_level: 'good',
      today_schedule: {
        lesson: { exists: true, schedule_plan_id: lessonPlan.id, title: lessonPlan.title },
        activity: { exists: true, title: 'نشاط تطبيقي إضافي' },
      },
    }],
  }, token);
  assert.equal(late.status, 201);

  // Absent and excused save directly; any recitation data sent is ignored.
  const absentExcused = await request('POST', '/daily-followup/bulk', {
    center_id: center.data.id, circle_id: circle.data.id, date: '2027-01-05',
    records: [
      {
        student_id: studentC.data.id, attendance_status: 'absent', absence_reason: 'مرض',
        hifz: part('done'), revision: part('done'),
      },
      {
        student_id: studentD.data.id, attendance_status: 'excused', attendance_note: 'إذن مسبق',
        hifz: part('done'), revision: part('done'),
      },
    ],
  }, token);
  assert.equal(absentExcused.data.saved, 2);

  const dailyView = await request('GET',
    `/daily-followup?center_id=${center.data.id}&circle_id=${circle.data.id}&date=2027-01-05`,
    undefined, token);
  assert.equal(dailyView.data.summary.recorded, 4);
  assert.equal(dailyView.data.summary.remaining, 0);
  assert.equal(dailyView.data.students.find((s) => s.id === studentC.data.id).followup.hifz.status, '');
  assert.equal(dailyView.data.students.find((s) => s.id === studentD.data.id).followup.revision.status, '');
  assert.ok(dailyView.data.today_schedule.some((plan) =>
    plan.title === 'نشاط تطبيقي إضافي' && plan.status === 'done'));

  const executed = await request('GET', '/executed', undefined, token);
  const executedRows = executed.data.items;
  assert.ok(Array.isArray(executedRows));
  assert.equal(executedRows.filter((plan) => plan.title === 'نشاط تطبيقي إضافي').length, 1);
  assert.ok(executedRows.some((plan) => plan.id === lessonPlan.id && plan.status === 'done'));

  // Invalid present record must not save or notify.
  const deliveriesBeforeInvalid = await request('GET', '/whatsapp-deliveries?scope=all', undefined, token);
  const invalid = await request('POST', '/daily-followup/bulk', {
    center_id: center.data.id, circle_id: circle.data.id, date: '2027-01-06',
    records: [{
      student_id: studentA.data.id, attendance_status: 'present', hifz: part('done'),
    }],
  }, token);
  assert.equal(invalid.status, 400);
  assert.match(invalid.data.errors[0].error, /راجع/);
  const deliveriesAfterInvalid = await request('GET', '/whatsapp-deliveries?scope=all', undefined, token);
  assert.equal(deliveriesAfterInvalid.data.deliveries.length, deliveriesBeforeInvalid.data.deliveries.length);

  // Streaks: present/late recorded days only. Absent neither counts nor breaks.
  const streakDay = async (date, attendance = 'present') => request('POST', '/daily-followup/bulk', {
    center_id: center.data.id, circle_id: circle.data.id, date,
    records: [{
      student_id: studentD.data.id, attendance_status: attendance,
      hifz: part('not_done'), revision: part('not_done'),
    }],
  }, token);
  await streakDay('2027-01-06');
  let streakCheck = await request('POST', '/daily-followup/streak-alerts/check', {
    date: '2027-01-06', center_id: center.data.id, circle_id: circle.data.id,
    student_id: studentD.data.id,
  }, token);
  assert.deepEqual(streakCheck.data.alerts.map((alert) => [alert.type, alert.days]).sort(),
    [['hifz', 1], ['revision', 1]]);
  assert.ok(streakCheck.data.alerts.every((alert) => alert.student_name === studentD.data.full_name));
  const createdFirst = streakCheck.data.created.length;
  streakCheck = await request('POST', '/daily-followup/streak-alerts/check', {
    date: '2027-01-06', center_id: center.data.id, circle_id: circle.data.id,
    student_id: studentD.data.id,
  }, token);
  assert.equal(streakCheck.data.created.length, 0, 'repeated streak scan is deduped');
  assert.ok(createdFirst >= 2);

  await streakDay('2027-01-07', 'late');
  streakCheck = await request('POST', '/daily-followup/streak-alerts/check', {
    date: '2027-01-07', student_id: studentD.data.id,
  }, token);
  assert.ok(streakCheck.data.alerts.every((alert) => alert.days === 2));

  await request('POST', '/daily-followup/bulk', {
    center_id: center.data.id, circle_id: circle.data.id, date: '2027-01-08',
    records: [{ student_id: studentD.data.id, attendance_status: 'absent' }],
  }, token);
  await streakDay('2027-01-09');
  streakCheck = await request('POST', '/daily-followup/streak-alerts/check', {
    date: '2027-01-09', student_id: studentD.data.id,
  }, token);
  assert.ok(streakCheck.data.alerts.every((alert) => alert.days === 3));

  const dashboard = await request('GET',
    `/dashboard?center_id=${center.data.id}&circle_id=${circle.data.id}&date=2027-01-09`, undefined, token);
  assert.ok(dashboard.data.followupAlerts.some((alert) =>
    alert.student_id === studentD.data.id && alert.days === 3));

  // Previous-day edit by teacher; parent cannot write or view another child.
  const history = await request('GET', `/students/${studentA.data.id}/followup-history`, undefined, token);
  const followupId = history.data.history.find((row) => row.date === '2027-01-05').id;
  const forbiddenWrite = await request('PUT', `/daily-followup/${followupId}`, {
    attendance_status: 'absent',
  }, parent.data.token);
  assert.equal(forbiddenWrite.status, 403);
  const forbiddenHistory = await request('GET',
    `/students/${studentA.data.id}/followup-history`, undefined, otherParent.data.token);
  assert.equal(forbiddenHistory.status, 403);
  const forbiddenStats = await request('GET',
    `/statistics?student_id=${studentA.data.id}&period=month&date=2027-01-05`,
    undefined, otherParent.data.token);
  assert.equal(forbiddenStats.status, 403);

  // Statistics from actual records, all filters and rankings.
  const monthStats = await request('GET',
    `/statistics?center_id=${center.data.id}&circle_id=${circle.data.id}&period=month&date=2027-01-15`,
    undefined, token);
  assert.equal(monthStats.status, 200);
  assert.equal(monthStats.data.period.from, '2027-01-01');
  assert.equal(monthStats.data.period.to, '2027-01-31');
  assert.equal(monthStats.data.summary.recorded_days, 8);
  assert.equal(monthStats.data.summary.present, 3);
  assert.equal(monthStats.data.summary.late, 2);
  assert.equal(monthStats.data.summary.absent, 2);
  assert.equal(monthStats.data.summary.excused, 1);
  assert.equal(monthStats.data.summary.hifz_done, 2);
  assert.equal(monthStats.data.summary.revision_done, 0);
  assert.equal(monthStats.data.rankings.overall[0].student_id, studentA.data.id);
  assert.ok(monthStats.data.highlights.not_recited.some((s) => s.student_id === studentD.data.id));
  assert.equal(monthStats.data.source.table, 'daily_followups');
  assert.equal(monthStats.data.source.report_absences, 3);
  assert.equal(monthStats.data.source.report_hifz_records, 2);

  for (const period of ['day', 'week', 'month', 'year']) {
    const stats = await request('GET',
      `/statistics?center_id=${center.data.id}&circle_id=${circle.data.id}&period=${period}&date=2027-01-05`,
      undefined, token);
    assert.equal(stats.status, 200, period);
    assert.ok(stats.data.students.length >= 4, period);
    assert.ok(Array.isArray(stats.data.rankings.hifz), period);
  }
  const emptyStats = await request('GET',
    `/statistics?center_id=${center.data.id}&circle_id=${circle.data.id}&period=month&date=2026-01-15`,
    undefined, token);
  assert.equal(emptyStats.data.summary.recorded_days, 0);
  assert.equal(emptyStats.data.summary.hifz_rate, 0);
  assert.ok(emptyStats.data.students.every((student) => student.recorded_days === 0));

  const studentStats = await request('GET',
    `/statistics?student_id=${studentD.data.id}&period=month&date=2027-01-15`,
    undefined, token);
  assert.equal(studentStats.data.detail.student.student_id, studentD.data.id);
  assert.equal(studentStats.data.detail.student.hifz_not_done, 3);
  assert.equal(studentStats.data.detail.student.revision_not_done, 3);
  assert.equal(studentStats.data.detail.student.absent, 1);
  assert.equal(studentStats.data.detail.student.excused, 1);
  assert.ok(studentStats.data.detail.previous);
  assert.ok(studentStats.data.detail.delta);

  const annualStats = await request('GET',
    `/statistics?center_id=${center.data.id}&period=year&date=2027-06-01`, undefined, token);
  assert.equal(annualStats.data.monthly_series.length, 12);
  assert.equal(annualStats.data.annual_series[0].recorded_days, 8);

  const monthly = await request('GET',
    `/monthly-report?circle_id=${circle.data.id}&month=2027-01`, undefined, token);
  assert.equal(monthly.status, 200);
  assert.equal(monthly.data.students.find((s) => s.id === studentD.data.id).values.absences, '2');
  assert.ok(monthly.data.plans.lessons.some((row) => row.cells[0] === 'أحكام النون الساكنة' && row.cells[2] === '2027-01-05'));
  assert.ok(monthly.data.plans.activities.some((row) => row.cells[4] === 'مسابقة جزء عم' && row.cells[6] === '2027-01-05'));

  // Editing profile and changing circle teacher preserves follow-up history.
  const profileBefore = await request('GET', `/students/${studentA.data.id}`, undefined, token);
  assert.equal(profileBefore.data.student.residence, 'حي الجول القبلي');
  assert.equal(profileBefore.data.student.teacher_name, 'المعلم الأساسي');
  const circleUpdate = await request('PUT', `/circles/${circle.data.id}`, {
    teacher_id: secondTeacher.data.user.id,
  }, token);
  assert.equal(circleUpdate.status, 200);
  const editedA = await request('PUT', `/students/${studentA.data.id}`, {
    school_grade: 'السابع', guardian_relation: 'والد',
  }, token);
  assert.equal(editedA.data.school_grade, 'السابع');
  assert.equal(editedA.data.teacher_name, 'المعلم البديل');
  const historyAfterEdit = await request('GET',
    `/students/${studentA.data.id}/followup-history`, undefined, token);
  assert.equal(historyAfterEdit.data.history.length, history.data.history.length);

  // Delivery failure is visible in the log and retry succeeds in dry-run.
  const deliveries = await request('GET', '/whatsapp-deliveries?scope=all', undefined, token);
  const followupDeliveries = deliveries.data.deliveries.filter((item) =>
    item.student_id === studentA.data.id && item.event_type === 'followup');
  assert.equal(followupDeliveries.length, 2);
  assert.ok(followupDeliveries.every((item) => item.provider_message_id.startsWith('dry-run-')));
  const correctionDeliveries = deliveries.data.deliveries.filter((item) =>
    item.student_id === studentA.data.id && item.event_type === 'followup_correction');
  assert.equal(correctionDeliveries.length, 2);

  const db = new DatabaseSync(path.join(dataDir, 'halaqa.db'));
  const uniqueRows = db.prepare(
    'SELECT COUNT(*) AS count FROM daily_followups WHERE student_id = ? AND date = ?'
  ).get(studentA.data.id, '2027-01-05');
  assert.equal(uniqueRows.count, 1);
  db.prepare(
    "UPDATE whatsapp_deliveries SET status = 'failed', error_message = 'mock failure' WHERE id = ?"
  ).run(followupDeliveries[0].id);
  db.close();
  const failedLog = await request('GET', '/whatsapp-deliveries?scope=all', undefined, token);
  assert.equal(failedLog.data.deliveries.find((item) => item.id === followupDeliveries[0].id).status, 'failed');
  const retried = await request('POST',
    `/whatsapp-deliveries/${followupDeliveries[0].id}/retry`, {}, token);
  assert.equal(retried.status, 200);
  assert.equal(retried.data.status, 'sent');

  // Static guarantees for the independent section, sequential tiles and report.
  const appJs = fs.readFileSync(path.join(root, 'public/js/app.js'), 'utf8');
  const dailyJs = fs.readFileSync(path.join(root, 'public/js/views/daily.js'), 'utf8');
  const statsJs = fs.readFileSync(path.join(root, 'public/js/views/statistics.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public/css/index.css'), 'utf8');
  assert.match(appJs, /id: 'statistics', label: 'الإحصائيات'/);
  assert.match(dailyJs, /daily-student-tile/);
  assert.match(dailyJs, /الغائب والمستأذن يُحفظان مباشرة/);
  assert.match(dailyJs, /حفظ والانتقال للطالب التالي/);
  assert.match(statsJs, /stats-podium/);
  assert.match(statsJs, /stats-donut/);
  assert.match(css, /\.monthly-sheet th, \.monthly-sheet \.band \{\s*background: #e9f1dd;/);
  assert.match(css, /\.monthly-sheet tbody td:nth-child\(2\) \{ white-space: nowrap; \}/);
});
