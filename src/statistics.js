const { db } = require('./db');

const DAY_MS = 24 * 60 * 60 * 1000;
const iso = (date) => date.toISOString().slice(0, 10);
const parseDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
};
const addDays = (date, days) => new Date(date.getTime() + days * DAY_MS);
const round1 = (value) => Math.round((Number(value) || 0) * 10) / 10;
const percent = (part, total) => total ? round1((part / total) * 100) : 0;

function resolveStatisticsPeriod(query = {}, today = iso(new Date())) {
  const explicitFrom = parseDate(query.from);
  const explicitTo = parseDate(query.to);
  if (explicitFrom && explicitTo) {
    const from = explicitFrom <= explicitTo ? explicitFrom : explicitTo;
    const to = explicitFrom <= explicitTo ? explicitTo : explicitFrom;
    const length = Math.round((to - from) / DAY_MS) + 1;
    return {
      period: 'custom', from: iso(from), to: iso(to),
      previous_from: iso(addDays(from, -length)),
      previous_to: iso(addDays(from, -1)),
    };
  }
  const period = ['day', 'week', 'month', 'year', 'all'].includes(query.period)
    ? query.period : 'month';
  const anchor = parseDate(query.date) || parseDate(today) || new Date();
  let from;
  let to;
  if (period === 'all') {
    from = new Date(Date.UTC(2000, 0, 1));
    to = anchor;
  } else if (period === 'day') {
    from = anchor; to = anchor;
  } else if (period === 'week') {
    // الأسبوع من الأحد إلى السبت.
    from = addDays(anchor, -anchor.getUTCDay());
    to = addDays(from, 6);
  } else if (period === 'year') {
    from = new Date(Date.UTC(anchor.getUTCFullYear(), 0, 1));
    to = new Date(Date.UTC(anchor.getUTCFullYear(), 11, 31));
  } else {
    from = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1));
    to = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0));
  }
  const length = Math.round((to - from) / DAY_MS) + 1;
  return {
    period,
    from: iso(from),
    to: iso(to),
    previous_from: period === 'all' ? iso(from) : iso(addDays(from, -length)),
    previous_to: period === 'all' ? iso(addDays(from, -1)) : iso(addDays(from, -1)),
  };
}

function emptyMetrics(student) {
  return {
    id: student.id,
    student_id: student.id,
    full_name: student.full_name,
    level: student.level,
    center_id: student.center_id,
    center_name: student.center_name || '',
    circle_id: student.circle_id,
    circle_name: student.circle_name || '',
    teacher_name: student.teacher_name || '',
    total_juz_memorized: student.total_juz_memorized,
    points: student.points,
    current_surah: student.current_surah,
    recorded_days: 0,
    attendance_days: 0,
    present: 0, absent: 0, late: 0, excused: 0, attended: 0,
    attendance_rate: 0, absence_rate: 0, late_rate: 0, excused_rate: 0,
    discipline_score: 0,
    opportunities: 0,
    hifz_done: 0, hifz_not_done: 0, hifz_rate: 0,
    revision_done: 0, revision_not_done: 0, revision_rate: 0,
    hifz_ayahs: 0, revision_ayahs: 0,
    hifz_amounts: [], revision_amounts: [],
    avg_hifz_score: 0, avg_revision_score: 0, avg_score: 0,
    performance_score: 0,
    period_points: 0,
    overall_score: 0,
    lesson_days: 0, activity_days: 0,
  };
}

function finalizeMetrics(metric, scoreSums) {
  metric.attended = metric.present + metric.late;
  metric.attendance_rate = percent(metric.attended, metric.attendance_days);
  metric.absence_rate = percent(metric.absent, metric.attendance_days);
  metric.late_rate = percent(metric.late, metric.attendance_days);
  metric.excused_rate = percent(metric.excused, metric.attendance_days);
  metric.discipline_score = metric.attendance_days
    ? round1(((metric.present * 3 + metric.late * 2 + metric.excused) /
      (metric.attendance_days * 3)) * 100)
    : 0;
  metric.hifz_rate = percent(metric.hifz_done, metric.opportunities);
  metric.revision_rate = percent(metric.revision_done, metric.opportunities);
  metric.avg_hifz_score = scoreSums.hifzCount
    ? round1(scoreSums.hifz / scoreSums.hifzCount) : 0;
  metric.avg_revision_score = scoreSums.revisionCount
    ? round1(scoreSums.revision / scoreSums.revisionCount) : 0;
  metric.avg_score = scoreSums.allCount ? round1(scoreSums.all / scoreSums.allCount) : 0;
  metric.performance_score = metric.avg_score;
  metric.overall_score = round1(
    metric.attendance_rate * 0.4 + metric.hifz_rate * 0.25 +
    metric.revision_rate * 0.25 + metric.performance_score * 0.1
  );
  return metric;
}

function metricsFor(students, rows) {
  const byId = new Map(students.map((student) => [student.id, emptyMetrics(student)]));
  const sums = new Map(students.map((student) => [student.id, {
    hifz: 0, hifzCount: 0, revision: 0, revisionCount: 0, all: 0, allCount: 0,
  }]));
  rows.forEach((row) => {
    const metric = byId.get(row.student_id);
    if (!metric) return;
    const sum = sums.get(row.student_id);
    metric.recorded_days += 1;
    metric.period_points += Number(row.points_awarded || 0);
    if (row.attendance_status) {
      metric.attendance_days += 1;
      metric[row.attendance_status] += 1;
    }
    if (['present', 'late'].includes(row.attendance_status)) {
      metric.opportunities += 1;
      if (row.hifz_status === 'done') {
        metric.hifz_done += 1;
        metric.hifz_ayahs += Math.max(0, Number(row.hifz_ayah_to || 0) - Number(row.hifz_ayah_from || 0) + 1);
        if (row.hifz_amount) metric.hifz_amounts.push(row.hifz_amount);
        if (row.hifz_score !== null && row.hifz_score !== undefined) {
          sum.hifz += Number(row.hifz_score); sum.hifzCount += 1;
          sum.all += Number(row.hifz_score); sum.allCount += 1;
        }
      } else {
        metric.hifz_not_done += 1;
      }
      if (row.revision_status === 'done') {
        metric.revision_done += 1;
        metric.revision_ayahs += Math.max(0, Number(row.revision_ayah_to || 0) - Number(row.revision_ayah_from || 0) + 1);
        if (row.revision_amount) metric.revision_amounts.push(row.revision_amount);
        if (row.revision_score !== null && row.revision_score !== undefined) {
          sum.revision += Number(row.revision_score); sum.revisionCount += 1;
          sum.all += Number(row.revision_score); sum.allCount += 1;
        }
      } else {
        metric.revision_not_done += 1;
      }
      if (row.lesson_today) metric.lesson_days += 1;
      if (row.activity_today) metric.activity_days += 1;
    }
  });
  return students.map((student) => finalizeMetrics(byId.get(student.id), sums.get(student.id)));
}

function ranked(metrics, compare) {
  return [...metrics].sort(compare).map((metric, index) => ({ ...metric, rank: index + 1 }));
}

function buildStatistics({ studentIds, centerId = null, circleId = null, studentId = null, period }) {
  const ids = studentId ? studentIds.filter((id) => id === Number(studentId)) : studentIds;
  const placeholders = ids.length ? ids.map(() => '?').join(',') : '-1';
  const students = ids.length ? db.prepare(
    `SELECT s.*, c.name AS circle_name, cen.name AS center_name, t.name AS teacher_name
       FROM students s
       LEFT JOIN circles c ON c.id = s.circle_id
       LEFT JOIN centers cen ON cen.id = s.center_id
       LEFT JOIN users t ON t.id = c.teacher_id
      WHERE s.id IN (${placeholders})
        AND (? IS NULL OR s.center_id = ?)
        AND (? IS NULL OR s.circle_id = ?)
      ORDER BY s.id ASC`
  ).all(...ids, centerId, centerId, circleId, circleId) : [];
  const selectedIds = students.map((student) => student.id);
  const selectedPlaceholders = selectedIds.length ? selectedIds.map(() => '?').join(',') : '-1';
  const rowsFor = (from, to) => selectedIds.length ? db.prepare(
    `SELECT * FROM daily_followups
      WHERE student_id IN (${selectedPlaceholders}) AND date BETWEEN ? AND ?
      ORDER BY date ASC, student_id ASC, id ASC`
  ).all(...selectedIds, from, to) : [];
  const rows = rowsFor(period.from, period.to);
  const previousRows = period.period === 'all' ? [] : rowsFor(period.previous_from, period.previous_to);
  const metrics = metricsFor(students, rows);
  const previousMetrics = metricsFor(students, previousRows);
  const previousById = new Map(previousMetrics.map((metric) => [metric.id, metric]));

  const byOverall = ranked(metrics, (a, b) =>
    b.overall_score - a.overall_score || b.hifz_done - a.hifz_done ||
    b.revision_done - a.revision_done || a.full_name.localeCompare(b.full_name, 'ar'));
  const byHifz = ranked(metrics, (a, b) =>
    b.hifz_done - a.hifz_done || b.hifz_rate - a.hifz_rate ||
    b.hifz_ayahs - a.hifz_ayahs || a.full_name.localeCompare(b.full_name, 'ar'));
  const byRevision = ranked(metrics, (a, b) =>
    b.revision_done - a.revision_done || b.revision_rate - a.revision_rate ||
    b.revision_ayahs - a.revision_ayahs || a.full_name.localeCompare(b.full_name, 'ar'));
  const byDiscipline = ranked(metrics, (a, b) =>
    b.discipline_score - a.discipline_score || b.attendance_rate - a.attendance_rate ||
    a.absent - b.absent || a.late - b.late || a.full_name.localeCompare(b.full_name, 'ar'));
  const recorded = metrics.filter((metric) => metric.recorded_days > 0);
  const withOpportunities = metrics.filter((metric) => metric.opportunities > 0);

  const seriesByDate = new Map();
  const seriesByMonth = new Map();
  const addSeries = (map, key, row) => {
    if (!map.has(key)) {
      map.set(key, {
        date: key, month: key.slice(0, 7), recorded: 0, recorded_days: 0,
        present: 0, absent: 0, late: 0, excused: 0,
        hifz_done: 0, hifz_not_done: 0, revision_done: 0, revision_not_done: 0,
      });
    }
    const item = map.get(key);
    item.recorded += 1;
    item.recorded_days += 1;
    if (row.attendance_status) item[row.attendance_status] += 1;
    if (['present', 'late'].includes(row.attendance_status)) {
      item[row.hifz_status === 'done' ? 'hifz_done' : 'hifz_not_done'] += 1;
      item[row.revision_status === 'done' ? 'revision_done' : 'revision_not_done'] += 1;
    }
  };
  rows.forEach((row) => {
    addSeries(seriesByDate, row.date, row);
    addSeries(seriesByMonth, row.date.slice(0, 7), row);
  });
  const dailySeries = [...seriesByDate.values()];
  let monthlySeries = [...seriesByMonth.values()].map((item) => ({ ...item, date: item.month }));
  if (period.period === 'year') {
    const year = period.from.slice(0, 4);
    monthlySeries = Array.from({ length: 12 }, (_, index) => {
      const month = `${year}-${String(index + 1).padStart(2, '0')}`;
      return monthlySeries.find((item) => item.month === month) || {
        date: month, month, recorded: 0, recorded_days: 0,
        present: 0, absent: 0, late: 0, excused: 0,
        hifz_done: 0, hifz_not_done: 0, revision_done: 0, revision_not_done: 0,
      };
    });
  }
  const annualSeries = [{
    date: period.from.slice(0, 4),
    year: period.from.slice(0, 4),
    recorded: rows.length,
    recorded_days: rows.length,
    present: rows.filter((row) => row.attendance_status === 'present').length,
    absent: rows.filter((row) => row.attendance_status === 'absent').length,
    late: rows.filter((row) => row.attendance_status === 'late').length,
    excused: rows.filter((row) => row.attendance_status === 'excused').length,
    hifz_done: rows.filter((row) => row.hifz_status === 'done').length,
    revision_done: rows.filter((row) => row.revision_status === 'done').length,
  }];

  const gradeCounts = new Map();
  rows.forEach((row) => {
    [['hifz', row.hifz_status, row.hifz_grade], ['revision', row.revision_status, row.revision_grade]]
      .forEach(([, status, grade]) => {
        if (status === 'done' && grade) gradeCounts.set(grade, (gradeCounts.get(grade) || 0) + 1);
      });
  });

  const summaryMetric = metricsFor(
    [{ id: 0, full_name: 'الكل', level: '', center_id: centerId, circle_id: circleId }],
    rows.map((row) => ({ ...row, student_id: 0 }))
  )[0];
  const circles = [...new Map(students.filter((s) => s.circle_id).map((s) => [s.circle_id, s])).values()]
    .map((student) => {
      const circleStudents = students.filter((item) => item.circle_id === student.circle_id);
      const circleRows = rows.filter((row) => row.circle_id === student.circle_id);
      const aggregate = metricsFor(
        [{ id: 0, full_name: student.circle_name, level: '', center_id: student.center_id, circle_id: student.circle_id }],
        circleRows.map((row) => ({ ...row, student_id: 0 }))
      )[0];
      return {
        id: student.circle_id,
        name: student.circle_name,
        center_id: student.center_id,
        center_name: student.center_name,
        student_count: circleStudents.length,
        avg_juz: circleStudents.length
          ? round1(circleStudents.reduce((sum, item) => sum + Number(item.total_juz_memorized || 0), 0) / circleStudents.length)
          : 0,
        avg_score: aggregate.avg_score,
        attendance_rate: aggregate.attendance_rate,
        hifz_rate: aggregate.hifz_rate,
        revision_rate: aggregate.revision_rate,
        recorded_days: aggregate.recorded_days,
      };
    });

  // مصدر الشهري/السنوي الخلفي: الحضور والتسميع المتزامنان من المتابعة نفسها.
  const sourceCounts = selectedIds.length ? db.prepare(
    `SELECT
       (SELECT COUNT(*) FROM attendance WHERE student_id IN (${selectedPlaceholders}) AND date BETWEEN ? AND ?) AS attendance_records,
       (SELECT COUNT(*) FROM attendance WHERE student_id IN (${selectedPlaceholders}) AND date BETWEEN ? AND ? AND status IN ('absent','excused')) AS report_absences,
       (SELECT COUNT(*) FROM recitations WHERE student_id IN (${selectedPlaceholders}) AND date BETWEEN ? AND ? AND type = 'hifz') AS report_hifz_records,
       (SELECT COUNT(*) FROM recitations WHERE student_id IN (${selectedPlaceholders}) AND date BETWEEN ? AND ? AND type LIKE 'revision%') AS report_revision_records`
  ).get(
    ...selectedIds, period.from, period.to,
    ...selectedIds, period.from, period.to,
    ...selectedIds, period.from, period.to,
    ...selectedIds, period.from, period.to
  ) : { attendance_records: 0, report_absences: 0, report_hifz_records: 0, report_revision_records: 0 };

  const detailStudent = studentId ? metrics.find((metric) => metric.id === Number(studentId)) : null;
  const detail = detailStudent ? {
    student: detailStudent,
    previous: period.period === 'all' ? null : previousById.get(detailStudent.id) || null,
    delta: period.period !== 'all' && previousById.get(detailStudent.id) ? {
      overall_score: round1(detailStudent.overall_score - previousById.get(detailStudent.id).overall_score),
      attendance_rate: round1(detailStudent.attendance_rate - previousById.get(detailStudent.id).attendance_rate),
      hifz_done: detailStudent.hifz_done - previousById.get(detailStudent.id).hifz_done,
      hifz_rate: round1(detailStudent.hifz_rate - previousById.get(detailStudent.id).hifz_rate),
      revision_done: detailStudent.revision_done - previousById.get(detailStudent.id).revision_done,
      revision_rate: round1(detailStudent.revision_rate - previousById.get(detailStudent.id).revision_rate),
      absent: detailStudent.absent - previousById.get(detailStudent.id).absent,
    } : null,
    daily_series: dailySeries,
    monthly_series: monthlySeries,
    history: rows.filter((row) => row.student_id === detailStudent.id).reverse(),
  } : null;

  return {
    period,
    definitions: {
      attendance_rate: 'الحاضر + المتأخر ÷ أيام الحضور المسجلة في الفترة',
      hifz_rate: 'مرات التسميع المنجزة ÷ أيام الحضور أو التأخر المسجلة',
      revision_rate: 'مرات المراجعة المنجزة ÷ أيام الحضور أو التأخر المسجلة',
      discipline_score: 'نقاط الانضباط: حاضر 3، متأخر 2، مستأذن 1، غائب 0، مقسومة على الحد الأعلى لأيام التسجيل',
      overall_score: 'الحضور 40٪ + التسميع 25٪ + المراجعة 25٪ + الأداء 10٪',
    },
    summary: summaryMetric,
    students: byOverall,
    rankings: {
      overall: byOverall,
      hifz: byHifz,
      revision: byRevision,
      discipline: byDiscipline,
    },
    highlights: {
      most_hifz: withOpportunities.length ? byHifz.find((m) => m.opportunities > 0) : null,
      least_hifz: withOpportunities.length ? [...byHifz].reverse().find((m) => m.opportunities > 0) : null,
      not_recited: metrics.filter((m) => m.opportunities > 0 && m.hifz_done === 0),
      most_revision: withOpportunities.length ? byRevision.find((m) => m.opportunities > 0) : null,
      least_revision: withOpportunities.length ? [...byRevision].reverse().find((m) => m.opportunities > 0) : null,
      most_regular: recorded.length ? byDiscipline.find((m) => m.recorded_days > 0) : null,
      least_absent: recorded.length
        ? [...recorded].sort((a, b) => a.absent - b.absent || b.attendance_rate - a.attendance_rate)[0] : null,
      most_absent: recorded.length
        ? [...recorded].sort((a, b) => b.absent - a.absent || a.attendance_rate - b.attendance_rate)[0] : null,
    },
    daily_series: dailySeries,
    monthly_series: monthlySeries,
    annual_series: annualSeries,
    detail,
    source: {
      table: 'daily_followups',
      records: rows.length,
      ...sourceCounts,
      monthly_report_source: 'attendance + recitations المتزامنة من سجل المتابعة اليومية نفسه',
      annual_aggregation: 'تجميع شهري من daily_series/monthly_series دون قسم تقرير سنوي جديد',
    },
    // توافق خلفي مع واجهة التقارير السابقة.
    attendanceByDay: dailySeries.slice(-7),
    gradeDistribution: [...gradeCounts.entries()].map(([grade, cnt]) => ({ grade, cnt })),
    topStudents: byOverall.slice(0, 10),
    circlesPerformance: circles,
    recitationByType: [
      { type: 'hifz', cnt: summaryMetric.hifz_done },
      { type: 'revision_near', cnt: summaryMetric.revision_done },
    ].filter((item) => item.cnt > 0),
  };
}

module.exports = { resolveStatisticsPeriod, buildStatistics };
