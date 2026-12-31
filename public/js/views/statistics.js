import { api } from '../api.js';
import {
  escapeHtml, formatDateAr, shortDateAr, studentFullName, todayIso,
} from '../ui.js';

const PERIODS = [
  ['day', 'يوم'], ['week', 'أسبوع'], ['month', 'شهر'], ['year', 'سنة'],
];
const RANK_TABS = [
  ['overall', 'الترتيب العام'],
  ['hifz', 'التسميع'],
  ['revision', 'المراجعة'],
  ['discipline', 'الانضباط'],
];
const medal = (rank) => rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`;
const pct = (value) => `${Number(value || 0).toLocaleString('ar-EG', { maximumFractionDigits: 1 })}٪`;

function bar(label, value, className = '') {
  const width = Math.max(0, Math.min(100, Number(value || 0)));
  return `<div class="stats-bar-row">
    <span>${label}</span>
    <div class="stats-bar-track"><div class="stats-bar-fill ${className}" style="width:${width}%"></div></div>
    <strong>${pct(value)}</strong>
  </div>`;
}

function highlightCard(title, student, detail) {
  return `<article class="stats-highlight-card">
    <span>${title}</span>
    ${student ? `${studentFullName(student.full_name, 'stats-student-name')}<strong>${detail}</strong>`
      : '<strong>لا توجد بيانات في الفترة</strong>'}
  </article>`;
}

export async function renderStatisticsView(container, ctx) {
  let centerId = ctx.center_id || '';
  let circleId = ctx.circle_id || '';
  let studentId = ctx.student_id || '';
  let period = 'month';
  let anchorDate = ctx.date || todayIso();
  let rankTab = 'overall';
  let centers = await api.get('/centers');
  let circles = [];
  let students = [];
  let data = null;
  let detailData = null;

  async function loadOptions() {
    circles = centerId
      ? await api.get(`/circles?center_id=${centerId}`)
      : await api.get('/circles');
    if (circleId && !circles.some((circle) => circle.id === Number(circleId))) circleId = '';
    const params = new URLSearchParams();
    if (centerId) params.set('center_id', centerId);
    if (circleId) params.set('circle_id', circleId);
    students = await api.get(`/students${params.toString() ? `?${params}` : ''}`);
    if (studentId && !students.some((student) => student.id === Number(studentId))) studentId = '';
  }

  async function loadData() {
    await loadOptions();
    const params = new URLSearchParams({ period, date: anchorDate });
    if (centerId) params.set('center_id', centerId);
    if (circleId) params.set('circle_id', circleId);
    data = await api.get(`/statistics?${params}`);
    detailData = null;
    if (studentId) {
      const detailParams = new URLSearchParams(params);
      detailParams.set('student_id', studentId);
      detailData = await api.get(`/statistics?${detailParams}`);
    }
  }

  function podium() {
    const top = data.rankings.overall.slice(0, 3);
    if (!top.length || !data.summary.recorded_days) {
      return '<div class="empty-state">لا توجد سجلات متابعة في هذه الفترة بعد.</div>';
    }
    return `<div class="stats-podium" aria-label="المراكز الثلاثة الأولى">
      ${top.map((student) => `
        <button type="button" class="stats-podium-step rank-${student.rank}" data-stats-student="${student.id}">
          <span class="stats-medal">${medal(student.rank)}</span>
          ${studentFullName(student.full_name, 'stats-student-name')}
          <strong>${pct(student.overall_score)}</strong>
          <small>سمّع ${student.hifz_done} • راجع ${student.revision_done} • حضور ${pct(student.attendance_rate)}</small>
        </button>`).join('')}
    </div>`;
  }

  function rankingList() {
    const rows = data.rankings[rankTab] || [];
    if (!rows.length) return '<div class="empty-state">لا يوجد طلاب ضمن التصفية الحالية.</div>';
    return `<div class="stats-ranking-list">
      ${rows.map((student) => {
        const value = rankTab === 'hifz'
          ? `${student.hifz_done} مرة • ${pct(student.hifz_rate)}`
          : rankTab === 'revision'
            ? `${student.revision_done} مرة • ${pct(student.revision_rate)}`
            : rankTab === 'discipline'
              ? `${pct(student.discipline_score)} • غياب ${student.absent}`
              : pct(student.overall_score);
        const width = rankTab === 'hifz' ? student.hifz_rate
          : rankTab === 'revision' ? student.revision_rate
            : rankTab === 'discipline' ? student.discipline_score : student.overall_score;
        return `<button type="button" class="stats-rank-row ${student.rank <= 3 ? `top-${student.rank}` : ''}"
          data-stats-student="${student.id}">
          <span class="stats-rank-badge">${medal(student.rank)}</span>
          <span class="stats-rank-main">
            ${studentFullName(student.full_name, 'stats-student-name')}
            <span class="stats-rank-track"><span style="width:${Math.max(0, Math.min(100, width))}%"></span></span>
          </span>
          <strong>${value}</strong>
        </button>`;
      }).join('')}
    </div>`;
  }

  function comparisonChart() {
    if (!data.students.length) return '<div class="empty-state">لا توجد بيانات للمقارنة.</div>';
    return `<div class="stats-comparison">
      ${data.students.map((student) => `
        <button type="button" class="stats-compare-student" data-stats-student="${student.id}">
          ${studentFullName(student.full_name, 'stats-student-name')}
          ${bar('التسميع', student.hifz_rate, 'hifz')}
          ${bar('المراجعة', student.revision_rate, 'revision')}
          ${bar('الحضور', student.attendance_rate, 'attendance')}
        </button>`).join('')}
    </div>`;
  }

  function trendChart() {
    const series = period === 'year' ? data.monthly_series : data.daily_series;
    if (!series.length) return '<div class="empty-state">لا توجد أيام متابعة مسجلة في الفترة.</div>';
    const max = Math.max(1, ...series.map((item) =>
      item.present + item.late + item.absent + item.excused));
    return `<div class="stats-trend" role="img" aria-label="تطور الحضور والتسميع والمراجعة">
      ${series.map((item) => {
        const attended = item.present + item.late;
        return `<div class="stats-trend-col" title="${escapeHtml(item.date)}: حضور ${attended}، غياب ${item.absent}، تسميع ${item.hifz_done}، مراجعة ${item.revision_done}">
          <div class="stats-trend-bars">
            <span class="attendance" style="height:${(attended / max) * 100}%"></span>
            <span class="hifz" style="height:${(item.hifz_done / max) * 100}%"></span>
            <span class="revision" style="height:${(item.revision_done / max) * 100}%"></span>
            <span class="absent" style="height:${(item.absent / max) * 100}%"></span>
          </div>
          <small>${period === 'year' ? escapeHtml(item.month) : shortDateAr(item.date)}</small>
        </div>`;
      }).join('')}
    </div>
    <div class="stats-legend">
      <span><i class="attendance"></i>حضور</span><span><i class="hifz"></i>تسميع</span>
      <span><i class="revision"></i>مراجعة</span><span><i class="absent"></i>غياب</span>
    </div>`;
  }

  function studentCards() {
    if (!data.students.length) return '<div class="empty-state">لا يوجد طلاب ضمن التصفية الحالية.</div>';
    return `<div class="stats-student-grid">
      ${data.students.map((student) => `
        <button type="button" class="stats-student-card ${student.rank <= 3 ? `top-${student.rank}` : ''}"
          data-stats-student="${student.id}">
          <span class="stats-card-rank">${medal(student.rank)}</span>
          ${studentFullName(student.full_name, 'stats-student-name')}
          <small>${escapeHtml(student.center_name || '')} • ${escapeHtml(student.circle_name || 'بدون حلقة')}</small>
          <span class="stats-card-score">${pct(student.overall_score)}</span>
          ${bar('التسميع', student.hifz_rate, 'hifz')}
          ${bar('المراجعة', student.revision_rate, 'revision')}
          ${bar('الحضور', student.attendance_rate, 'attendance')}
          <span class="stats-card-meta">سمّع ${student.hifz_done} • راجع ${student.revision_done} • غاب ${student.absent}</span>
        </button>`).join('')}
    </div>`;
  }

  function detailSection() {
    if (!detailData?.detail) return '';
    const { student, previous, delta, daily_series: series, streak_alerts: streaks, history } =
      detailData.detail;
    const deltaText = (value, suffix = '') => value === undefined || value === null
      ? '—' : `${value > 0 ? '+' : ''}${value}${suffix}`;
    const max = Math.max(1, ...series.map((item) => item.hifz_done + item.revision_done + item.absent));
    return `<section class="card stats-detail" id="student-statistics-detail">
      <div class="card-header">
        <div>
          <span class="page-eyebrow">إحصائيات الطالب</span>
          <h3 class="card-title">${studentFullName(student.full_name, 'stats-student-name')}</h3>
          <p class="card-subtitle">${escapeHtml(student.center_name || '')} • ${escapeHtml(student.circle_name || '')} • ${escapeHtml(student.teacher_name || '')}</p>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" id="close-stats-detail">إغلاق التفاصيل</button>
      </div>
      <div class="stats-detail-grid">
        <div><span>الحضور</span><strong>${pct(student.attendance_rate)}</strong><small>${student.present} حاضر • ${student.late} متأخر</small></div>
        <div><span>الغياب والاستئذان</span><strong>${student.absent} / ${student.excused}</strong><small>غياب ${pct(student.absence_rate)}</small></div>
        <div><span>التسميع</span><strong>${student.hifz_done} مرة</strong><small>${pct(student.hifz_rate)} • لم يسمّع ${student.hifz_not_done}</small></div>
        <div><span>المراجعة</span><strong>${student.revision_done} مرة</strong><small>${pct(student.revision_rate)} • لم يراجع ${student.revision_not_done}</small></div>
        <div><span>مقدار الحفظ</span><strong>${student.hifz_ayahs} آية</strong><small>${escapeHtml(student.hifz_amounts.slice(-3).join('، ') || 'لا مقدار مسجل')}</small></div>
        <div><span>مقدار المراجعة</span><strong>${student.revision_ayahs} آية</strong><small>${escapeHtml(student.revision_amounts.slice(-3).join('، ') || 'لا مقدار مسجل')}</small></div>
        <div><span>أيام الانتظام</span><strong>${student.attended} يوم</strong><small>من ${student.attendance_days} يوم مسجل</small></div>
        <div><span>مستوى الأداء</span><strong>${pct(student.performance_score)}</strong><small>النتيجة العامة ${pct(student.overall_score)}</small></div>
      </div>
      ${streaks?.length ? `<div class="stats-alert-list">${streaks.map((alert) => `
        <p>⚠️ انقطاع ${escapeHtml(alert.type_label)}: ${alert.days} ${alert.days === 1 ? 'يوم' : 'أيام'} متتالية، آخر سجل ${escapeHtml(alert.latest_date)}.</p>`).join('')}</div>` : ''}
      <h4>تطوره خلال الفترة</h4>
      ${series.length ? `<div class="stats-trend detail-trend">${series.map((item) => `
        <div class="stats-trend-col" title="${escapeHtml(item.date)}">
          <div class="stats-trend-bars">
            <span class="hifz" style="height:${(item.hifz_done / max) * 100}%"></span>
            <span class="revision" style="height:${(item.revision_done / max) * 100}%"></span>
            <span class="absent" style="height:${(item.absent / max) * 100}%"></span>
          </div><small>${shortDateAr(item.date)}</small>
        </div>`).join('')}</div>` : '<div class="empty-state">لا توجد سجلات في الفترة.</div>'}
      <h4>مقارنة بالفترة السابقة</h4>
      ${previous && delta ? `<div class="stats-delta-grid">
        <div><span>النتيجة العامة</span><strong>${deltaText(delta.overall_score, '٪')}</strong></div>
        <div><span>الحضور</span><strong>${deltaText(delta.attendance_rate, '٪')}</strong></div>
        <div><span>التسميع</span><strong>${deltaText(delta.hifz_done)} مرة</strong></div>
        <div><span>المراجعة</span><strong>${deltaText(delta.revision_done)} مرة</strong></div>
        <div><span>الغياب</span><strong>${deltaText(delta.absent)} يوم</strong></div>
      </div>` : '<p class="section-desc">لا توجد فترة سابقة قابلة للمقارنة.</p>'}
      <h4>سجل الفترة</h4>
      ${history.length ? `<div class="item-list">${history.slice(0, 31).map((row) => `
        <div class="list-row"><div><strong>${formatDateAr(row.date)}</strong>
          <small>${escapeHtml({ present: 'حاضر', absent: 'غائب', late: 'متأخر', excused: 'مستأذن' }[row.attendance_status] || 'غير مسجل')} • تسميع: ${row.hifz_status === 'done' ? escapeHtml(row.hifz_amount || 'منجز') : 'لم يسمّع'} • مراجعة: ${row.revision_status === 'done' ? escapeHtml(row.revision_amount || 'منجزة') : 'لم يراجع'}</small></div></div>`).join('')}</div>`
        : '<div class="empty-state">لا يوجد سجل في الفترة.</div>'}
    </section>`;
  }

  function render() {
    const summary = data.summary;
    const attendanceTotal = Math.max(1, summary.attendance_days);
    const presentDeg = (summary.present / attendanceTotal) * 360;
    const lateDeg = presentDeg + (summary.late / attendanceTotal) * 360;
    const excusedDeg = lateDeg + (summary.excused / attendanceTotal) * 360;
    container.innerHTML = `
      <div class="section-header page-hero">
        <div>
          <span class="page-eyebrow">تحليل من سجلات المتابعة الفعلية فقط</span>
          <h2 class="section-title">الإحصائيات</h2>
          <p class="section-desc">ترتيب ورسوم للحضور والتسميع والمراجعة والانضباط، مستقلة عن المتابعة اليومية والتقارير.</p>
        </div>
        <span class="badge badge-info">${escapeHtml(data.period.from)} ← ${escapeHtml(data.period.to)}</span>
      </div>

      <div class="card stats-filters">
        <div class="stats-period-tabs" role="tablist" aria-label="الفترة الزمنية">
          ${PERIODS.map(([value, label]) => `
            <button type="button" class="${period === value ? 'active' : ''}" data-stats-period="${value}">${label}</button>`).join('')}
        </div>
        <div class="filter-bar">
          <label>التاريخ<input class="form-control" type="date" id="stats-date" value="${anchorDate}" /></label>
          <label>المركز<select class="form-control" id="stats-center">
            <option value="">كل المراكز</option>
            ${centers.map((center) => `<option value="${center.id}" ${Number(centerId) === center.id ? 'selected' : ''}>${escapeHtml(center.name)}</option>`).join('')}
          </select></label>
          <label>الحلقة<select class="form-control" id="stats-circle">
            <option value="">كل الحلقات</option>
            ${circles.map((circle) => `<option value="${circle.id}" ${Number(circleId) === circle.id ? 'selected' : ''}>${escapeHtml(circle.name)}</option>`).join('')}
          </select></label>
          <label>الطالب<select class="form-control" id="stats-student">
            <option value="">كل الطلاب</option>
            ${students.map((student) => `<option value="${student.id}" ${Number(studentId) === student.id ? 'selected' : ''}>${escapeHtml(student.full_name)}</option>`).join('')}
          </select></label>
        </div>
        <p class="stats-definitions">
          نسبة الحضور = حاضر + متأخر ÷ أيام التسجيل. نسبة التسميع/المراجعة = المنجز ÷ أيام الحضور أو التأخر.
          لا تُستخدم أرقام تجريبية؛ كل قيمة من سجل المتابعة اليومية.
        </p>
      </div>

      ${data.streak_alerts?.length ? `<section class="card stats-alert-card">
        <div class="card-header"><h3 class="card-title">تنبيهات الانقطاع</h3><span class="badge badge-warning">${data.streak_alerts.length}</span></div>
        <div class="stats-alert-list">${data.streak_alerts.slice(0, 12).map((alert) => `
          <button type="button" data-stats-student="${alert.student_id}">
            ${studentFullName(alert.student_name, 'stats-student-name')}
            <span>انقطاع ${escapeHtml(alert.type_label)} ${alert.days} ${alert.days === 1 ? 'يوم' : 'أيام'} متتالية</span>
          </button>`).join('')}</div>
      </section>` : ''}

      <div class="stats-summary-grid">
        <section class="card stats-donut-card">
          <h3>الحضور والغياب</h3>
          <div class="stats-donut" style="background:conic-gradient(var(--emerald-600) 0 ${presentDeg}deg, var(--gold-500) ${presentDeg}deg ${lateDeg}deg, #3b7ea1 ${lateDeg}deg ${excusedDeg}deg, #c54848 ${excusedDeg}deg 360deg)">
            <div><strong>${pct(summary.attendance_rate)}</strong><span>حضور</span></div>
          </div>
          <div class="stats-legend">
            <span>حاضر ${summary.present}</span><span>متأخر ${summary.late}</span>
            <span>مستأذن ${summary.excused}</span><span>غائب ${summary.absent}</span>
          </div>
        </section>
        <section class="card stats-kpi-card"><span>سجلات الفترة</span><strong>${summary.recorded_days}</strong><small>${data.students.length} طالب ضمن التصفية</small></section>
        <section class="card stats-kpi-card"><span>التسميع</span><strong>${summary.hifz_done}</strong><small>${pct(summary.hifz_rate)} • لم يسمّع ${summary.hifz_not_done}</small></section>
        <section class="card stats-kpi-card"><span>المراجعة</span><strong>${summary.revision_done}</strong><small>${pct(summary.revision_rate)} • لم يراجع ${summary.revision_not_done}</small></section>
        <section class="card stats-kpi-card"><span>الانضباط</span><strong>${pct(summary.discipline_score)}</strong><small>غياب ${pct(summary.absence_rate)}</small></section>
      </div>

      <section class="card">
        <div class="card-header"><div><h3 class="card-title">لوحة الترتيب</h3><p class="card-subtitle">مخطط هرمي للأول والثاني والثالث</p></div></div>
        ${podium()}
      </section>

      <div class="stats-highlights">
        ${highlightCard('الأكثر تسميعًا', data.highlights.most_hifz,
          data.highlights.most_hifz ? `${data.highlights.most_hifz.hifz_done} مرة • ${pct(data.highlights.most_hifz.hifz_rate)}` : '')}
        ${highlightCard('الأقل تسميعًا', data.highlights.least_hifz,
          data.highlights.least_hifz ? `${data.highlights.least_hifz.hifz_done} مرة • ${pct(data.highlights.least_hifz.hifz_rate)}` : '')}
        ${highlightCard('الأكثر مراجعة', data.highlights.most_revision,
          data.highlights.most_revision ? `${data.highlights.most_revision.revision_done} مرة • ${pct(data.highlights.most_revision.revision_rate)}` : '')}
        ${highlightCard('الأقل مراجعة', data.highlights.least_revision,
          data.highlights.least_revision ? `${data.highlights.least_revision.revision_done} مرة • ${pct(data.highlights.least_revision.revision_rate)}` : '')}
        ${highlightCard('الأكثر انتظامًا', data.highlights.most_regular,
          data.highlights.most_regular ? pct(data.highlights.most_regular.discipline_score) : '')}
        ${highlightCard('الأقل غيابًا', data.highlights.least_absent,
          data.highlights.least_absent ? `${data.highlights.least_absent.absent} يوم غياب` : '')}
        ${highlightCard('الأكثر غيابًا', data.highlights.most_absent,
          data.highlights.most_absent ? `${data.highlights.most_absent.absent} يوم غياب` : '')}
        <article class="stats-highlight-card"><span>لم يسمّعوا في الفترة</span>
          <strong>${data.highlights.not_recited.length} طالب</strong>
          <small>${data.highlights.not_recited.map((student) => escapeHtml(student.full_name)).join('، ') || 'لا أحد'}</small>
        </article>
      </div>

      <div class="grid-2 stats-main-grid">
        <section class="card">
          <div class="card-header"><h3 class="card-title">مقارنة التسميع والمراجعة والحضور</h3></div>
          ${comparisonChart()}
        </section>
        <section class="card">
          <div class="card-header"><h3 class="card-title">الترتيب من الأعلى إلى الأقل</h3></div>
          <div class="view-tabs stats-rank-tabs">
            ${RANK_TABS.map(([value, label]) => `
              <button type="button" class="view-tab ${rankTab === value ? 'active' : ''}" data-rank-tab="${value}">${label}</button>`).join('')}
          </div>
          ${rankingList()}
        </section>
      </div>

      <section class="card">
        <div class="card-header"><div><h3 class="card-title">تطور الفترة</h3><p class="card-subtitle">أعمدة يومية، أو شهرية عند اختيار سنة</p></div></div>
        ${trendChart()}
      </section>

      <section>
        <div class="section-header"><div><h3 class="section-title">بطاقات إنجاز الطلاب</h3>
        <p class="section-desc">اضغط أي طالب لعرض إحصائياته وتطوره ومقارنته بالفترة السابقة.</p></div></div>
        ${studentCards()}
      </section>

      ${detailSection()}
    `;
    bind();
    if (detailData?.detail) {
      container.querySelector('#student-statistics-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  async function refresh() {
    container.innerHTML = '<div class="empty-state">جاري تحديث الإحصائيات من سجلات المتابعة...</div>';
    await loadData();
    render();
  }

  function bind() {
    container.querySelectorAll('[data-stats-period]').forEach((button) =>
      button.addEventListener('click', async () => { period = button.dataset.statsPeriod; await refresh(); }));
    container.querySelector('#stats-date')?.addEventListener('change', async (event) => {
      anchorDate = event.target.value || todayIso(); await refresh();
    });
    container.querySelector('#stats-center')?.addEventListener('change', async (event) => {
      centerId = event.target.value; circleId = ''; studentId = ''; await refresh();
    });
    container.querySelector('#stats-circle')?.addEventListener('change', async (event) => {
      circleId = event.target.value; studentId = ''; await refresh();
    });
    container.querySelector('#stats-student')?.addEventListener('change', async (event) => {
      studentId = event.target.value; await refresh();
    });
    container.querySelectorAll('[data-rank-tab]').forEach((button) =>
      button.addEventListener('click', () => { rankTab = button.dataset.rankTab; render(); }));
    container.querySelectorAll('[data-stats-student]').forEach((button) =>
      button.addEventListener('click', async () => {
        studentId = button.dataset.statsStudent;
        await refresh();
      }));
    container.querySelector('#close-stats-detail')?.addEventListener('click', async () => {
      studentId = ''; await refresh();
    });
  }

  await loadData();
  render();
}
