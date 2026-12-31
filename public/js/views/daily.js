import { api } from '../api.js';
import {
  escapeHtml, formatDateAr, icons, openModal, showToast, studentFullName, todayIso,
} from '../ui.js';
import { SURAHS } from '../surahs-data.js';

const ATTENDANCE = [
  ['present', 'حاضر'], ['absent', 'غائب'], ['late', 'متأخر'], ['excused', 'مستأذن'],
];
const ATTENDANCE_LABELS = Object.fromEntries(ATTENDANCE);
const GRADES = [
  ['excellent', 'ممتاز'], ['very_good', 'جيد جداً'], ['good', 'جيد'], ['needs_review', 'يحتاج إعادة'],
];

function surahOptions(selectedId) {
  return SURAHS.map((surah) =>
    `<option value="${surah.id}" data-juz="${surah.juz}" ${surah.id === Number(selectedId) ? 'selected' : ''}>${surah.id}. ${escapeHtml(surah.name)}</option>`
  ).join('');
}

function clone(value) {
  return value ? JSON.parse(JSON.stringify(value)) : null;
}

export async function renderDailyView(container, ctx) {
  const { user, navigate } = ctx;
  const isTeacher = user.role === 'teacher';
  const centers = await api.get('/centers');
  let centerId = ctx.center_id || centers[0]?.id || '';
  let circles = [];
  let circleId = ctx.circle_id || '';
  let date = ctx.date || todayIso();
  let data = null;
  let selectedId = null;
  let stage = 'students'; // students | attendance | details | summary
  const drafts = new Map();

  async function loadCircles() {
    circles = centerId ? await api.get(`/circles?center_id=${centerId}`) : [];
    if (!circles.some((circle) => circle.id === Number(circleId))) {
      circleId = circles[0]?.id || '';
    }
  }

  async function loadData() {
    await loadCircles();
    const params = new URLSearchParams({ date });
    if (centerId) params.set('center_id', centerId);
    if (circleId) params.set('circle_id', circleId);
    data = await api.get(`/daily-followup?${params.toString()}`);
  }

  function studentById(id) {
    return data.students.find((student) => student.id === Number(id));
  }

  function draftFor(student) {
    if (!drafts.has(student.id)) {
      const followup = student.followup || {};
      drafts.set(student.id, {
        attendance_status: followup.attendance_status || '',
        attendance_note: followup.attendance_note || '',
        absence_reason: followup.absence_reason || '',
        hifz: clone(followup.hifz) || {},
        revision: clone(followup.revision) || {},
        performance_level: followup.performance_level || '',
        today_schedule: clone(followup.today_schedule) || {
          lesson: { exists: false, title: '', schedule_plan_id: null },
          activity: { exists: false, title: '', schedule_plan_id: null },
        },
        notes: followup.notes || '',
      });
    }
    return drafts.get(student.id);
  }

  function partFields(student, draft, prefix, title, doneLabel, notDoneLabel) {
    const part = draft[prefix] || {};
    const plan = student.active_plans?.find((item) =>
      prefix === 'hifz' ? item.type === 'hifz' : item.type === 'revision');
    const selectedSurah = SURAHS.find((surah) => surah.id === Number(part.surah_number)) ||
      SURAHS.find((surah) => surah.name === student.current_surah) || SURAHS[77];
    const amount = part.amount || (part.status === 'done' ? '' : plan?.daily_target || '');
    return `
      <fieldset class="daily-part" data-part="${prefix}">
        <legend>${title}</legend>
        ${plan ? `<p class="daily-plan-target">المطلوب في التخطيط: <strong>${escapeHtml(plan.daily_target)}</strong> • ${escapeHtml(plan.surah_from)} ← ${escapeHtml(plan.surah_to)}</p>` : ''}
        <div class="daily-toggle-group" role="group" aria-label="${title}">
          <button type="button" class="daily-toggle ${part.status === 'done' ? 'active' : ''}" data-part-status="done">${doneLabel}</button>
          <button type="button" class="daily-toggle ${part.status === 'not_done' ? 'active danger' : ''}" data-part-status="not_done">${notDoneLabel}</button>
        </div>
        <input type="hidden" name="${prefix}_status" value="${escapeHtml(part.status || '')}" />
        <div class="daily-part-details form-grid" data-part-details ${part.status === 'done' ? '' : 'hidden'}>
          <div class="form-group"><label class="form-label">المقدار</label>
            <input class="form-control" name="${prefix}_amount" value="${escapeHtml(amount)}" placeholder="مثال: وجه واحد / خمس آيات" /></div>
          <div class="form-group"><label class="form-label">السورة</label>
            <select class="form-control" name="${prefix}_surah_number">${surahOptions(selectedSurah.id)}</select></div>
          <div class="form-group"><label class="form-label">الجزء</label>
            <input class="form-control" type="number" min="1" max="30" name="${prefix}_juz" value="${part.juz || selectedSurah.juz || ''}" /></div>
          <div class="form-group"><label class="form-label">من آية</label>
            <input class="form-control" type="number" min="1" name="${prefix}_ayah_from" value="${part.ayah_from || 1}" /></div>
          <div class="form-group"><label class="form-label">إلى آية / الموضع</label>
            <input class="form-control" type="number" min="1" name="${prefix}_ayah_to" value="${part.ayah_to || Math.min(10, selectedSurah.ayahs)}" /></div>
          <div class="form-group"><label class="form-label">الموضع الذي وصل إليه</label>
            <input class="form-control" name="${prefix}_position" value="${escapeHtml(part.position || '')}" placeholder="مثال: نهاية الوجه الثاني" /></div>
          <div class="form-group"><label class="form-label">تقييم ${prefix === 'hifz' ? 'التسميع' : 'المراجعة'}</label>
            <select class="form-control" name="${prefix}_grade">
              ${GRADES.map(([value, label]) => `<option value="${value}" ${part.grade === value ? 'selected' : ''}>${label}</option>`).join('')}
            </select></div>
          <div class="form-group"><label class="form-label">الدرجة</label>
            <input class="form-control" type="number" min="0" max="100" name="${prefix}_score" value="${part.score ?? 95}" /></div>
        </div>
      </fieldset>`;
  }

  function scheduleField(kind, label, draft) {
    const plans = (data.today_schedule || []).filter((plan) => plan.kind === kind);
    const item = draft.today_schedule?.[kind] || { exists: false, title: '', schedule_plan_id: null };
    const selectedPlan = plans.find((plan) => plan.id === Number(item.schedule_plan_id));
    const mode = !item.exists ? 'none' : selectedPlan ? String(selectedPlan.id) : 'custom';
    return `<fieldset class="daily-part daily-schedule-part" data-schedule-kind="${kind}">
      <legend>هل يوجد ${label} اليوم؟</legend>
      ${plans.length ? `<p class="daily-plan-target">من التخطيط اليوم: ${plans.map((plan) =>
        `<strong>${escapeHtml(plan.title)}</strong> (${plan.status === 'done' ? 'منفذ' : 'مخطط'})`).join('، ')}</p>` : ''}
      <div class="daily-toggle-group" role="group" aria-label="هل يوجد ${label} اليوم؟">
        <button type="button" class="daily-toggle ${item.exists ? 'active' : ''}" data-schedule-exists="1">نعم، يوجد ${label}</button>
        <button type="button" class="daily-toggle ${!item.exists ? 'active danger' : ''}" data-schedule-exists="0">لا يوجد</button>
      </div>
      <input type="hidden" name="${kind}_exists" value="${item.exists ? '1' : '0'}" />
      <div class="daily-schedule-details form-grid" data-schedule-details ${item.exists ? '' : 'hidden'}>
        <div class="form-group full"><label class="form-label">${label} اليوم</label>
          <select class="form-control" name="${kind}_schedule_plan_id">
            ${plans.map((plan) => `<option value="${plan.id}" ${mode === String(plan.id) ? 'selected' : ''}>${escapeHtml(plan.title)} — من التخطيط</option>`).join('')}
            <option value="custom" ${mode === 'custom' ? 'selected' : ''}>${label} آخر غير مخطط</option>
          </select></div>
        <div class="form-group full" data-schedule-custom ${mode === 'custom' ? '' : 'hidden'}>
          <label class="form-label">اسم ${label}</label>
          <input class="form-control" name="${kind}_title" value="${escapeHtml(mode === 'custom' ? item.title : '')}" placeholder="اكتب اسم ${label} باختصار" />
        </div>
      </div>
    </fieldset>`;
  }

  function progressHtml() {
    const total = data.summary?.total || 0;
    const recorded = data.summary?.recorded || 0;
    const percentValue = total ? Math.round((recorded / total) * 100) : 0;
    return `<div class="daily-progress card">
      <div><strong>تقدم متابعة الحلقة</strong><span>${recorded} من ${total} طالب • المتبقي ${Math.max(0, total - recorded)}</span></div>
      <div class="progress-track"><div class="progress-fill" style="width:${percentValue}%"></div></div>
      <strong>${percentValue}٪</strong>
    </div>`;
  }

  function alertsHtml() {
    if (!isTeacher || !data.streak_alerts?.length) return '';
    return `<section class="card stats-alert-card daily-alert-card">
      <div class="card-header"><h3 class="card-title">تنبيهات انقطاع التسميع والمراجعة</h3>
      <span class="badge badge-warning">${data.streak_alerts.length}</span></div>
      <div class="stats-alert-list">${data.streak_alerts.map((alert) => `
        <button type="button" data-open-student="${alert.student_id}">
          ${studentFullName(alert.student_name, 'daily-student-name')}
          <span>انقطاع ${escapeHtml(alert.type_label)} ${alert.days} ${alert.days === 1 ? 'يوم' : 'أيام'} متتالية</span>
        </button>`).join('')}</div>
    </section>`;
  }

  function studentTiles() {
    if (!data.students.length) {
      return `<div class="card empty-state"><h4>لا يوجد طلاب في هذه الحلقة</h4>
        <p>اختر مركزًا وحلقة فيهما طلاب، أو أضف الطلاب من قسم الطلاب.</p></div>`;
    }
    return `<div class="daily-student-tiles" aria-label="طلاب الحلقة">
      ${data.students.map((student) => {
        const status = student.followup?.attendance_status;
        return `<button type="button" class="daily-student-tile ${status ? `recorded status-${status}` : ''}"
          data-open-student="${student.id}" aria-label="${escapeHtml(student.full_name)}${status ? `، ${ATTENDANCE_LABELS[status]}` : ''}">
          ${studentFullName(student.full_name, 'daily-tile-name')}
          ${status ? `<span class="daily-tile-status" title="${ATTENDANCE_LABELS[status]}"></span>` : ''}
        </button>`;
      }).join('')}
    </div>`;
  }

  function attendancePanel(student) {
    const draft = draftFor(student);
    const index = data.students.findIndex((item) => item.id === student.id);
    return `<section class="card daily-flow-panel" data-student-panel="${student.id}">
      <div class="daily-flow-head">
        <button type="button" class="btn btn-ghost btn-sm" data-back-students>رجوع للطلاب</button>
        <span class="badge badge-info">الطالب ${index + 1} من ${data.students.length}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-history="${student.id}">السجل السابق</button>
      </div>
      ${studentFullName(student.full_name, 'daily-flow-student-name')}
      <p class="section-desc">اختر حالة الطالب. الغائب والمستأذن يُحفظان مباشرة دون تفاصيل التسميع والمراجعة.</p>
      <div class="daily-attendance-options">
        ${ATTENDANCE.map(([value, label]) => `
          <button type="button" class="daily-attendance-option status-${value} ${draft.attendance_status === value ? 'active' : ''}"
            data-attendance-option="${value}" ${isTeacher ? '' : 'disabled'}>${label}</button>`).join('')}
      </div>
      ${isTeacher ? `<div class="form-grid daily-optional-reason">
        <div class="form-group"><label class="form-label">سبب الغياب أو التأخر (اختياري)</label>
          <input class="form-control" name="absence_reason" value="${escapeHtml(draft.absence_reason)}" /></div>
        <div class="form-group"><label class="form-label">ملاحظة الحضور (اختيارية)</label>
          <input class="form-control" name="attendance_note" value="${escapeHtml(draft.attendance_note)}" /></div>
      </div>` : ''}
    </section>`;
  }

  function detailsPanel(student) {
    const draft = draftFor(student);
    const index = data.students.findIndex((item) => item.id === student.id);
    return `<section class="card daily-flow-panel" data-student-panel="${student.id}">
      <div class="daily-flow-head">
        <button type="button" class="btn btn-ghost btn-sm" data-back-attendance>رجوع للحالة</button>
        <span class="badge badge-success">${ATTENDANCE_LABELS[draft.attendance_status] || ''} • الطالب ${index + 1} من ${data.students.length}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-history="${student.id}">السجل السابق</button>
      </div>
      ${studentFullName(student.full_name, 'daily-flow-student-name')}
      <div class="daily-parts">
        ${partFields(student, draft, 'hifz', 'هل سمّع؟', 'سمّع', 'لم يسمّع')}
        ${partFields(student, draft, 'revision', 'هل راجع؟', 'راجع', 'لم يراجع')}
      </div>
      <div class="form-grid daily-notes-grid">
        <div class="form-group"><label class="form-label">مستوى الأداء العام</label>
          <select class="form-control" name="performance_level">
            <option value="">حسب تقييم التسميع/المراجعة</option>
            ${GRADES.map(([value, label]) => `<option value="${value}" ${draft.performance_level === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select></div>
        <div class="form-group"><label class="form-label">سبب التأخر (إن وجد)</label>
          <input class="form-control" name="absence_reason" value="${escapeHtml(draft.absence_reason)}" /></div>
      </div>
      <div class="daily-parts">
        ${scheduleField('lesson', 'درس', draft)}
        ${scheduleField('activity', 'نشاط', draft)}
      </div>
      <div class="form-group">
        <label class="form-label">ملاحظات المعلم</label>
        <textarea class="form-control" name="notes" rows="2">${escapeHtml(draft.notes)}</textarea>
      </div>
      <div class="daily-flow-actions">
        <button type="button" class="btn btn-ghost" data-back-students>الرجوع للطلاب دون حفظ</button>
        <button type="button" class="btn btn-primary" data-save-current>${icons.check} حفظ والانتقال للطالب التالي</button>
      </div>
    </section>`;
  }

  function summaryPanel() {
    const summary = data.summary || {};
    return `<section class="card daily-complete-panel">
      <span class="daily-complete-icon">${icons.check}</span>
      <h3>اكتملت متابعة الحلقة</h3>
      <p>سُجلت متابعة ${summary.recorded || 0} من ${summary.total || 0} طالب في ${formatDateAr(date)}.</p>
      <div class="planning-overview-stats">
        <div><span>حاضر</span><strong>${summary.present || 0}</strong></div>
        <div><span>غائب</span><strong>${summary.absent || 0}</strong></div>
        <div><span>متأخر</span><strong>${summary.late || 0}</strong></div>
        <div><span>مستأذن</span><strong>${summary.excused || 0}</strong></div>
        <div><span>سمّع</span><strong>${summary.hifz_done || 0}</strong></div>
        <div><span>راجع</span><strong>${summary.revision_done || 0}</strong></div>
      </div>
      <p class="section-desc">اضغط أي اسم للمراجعة أو التعديل؛ إعادة الحفظ تحدّث السجل نفسه ولا تكرر الإشعار إلا عند تصحيح جوهري.</p>
      ${studentTiles()}
    </section>`;
  }

  function readPanel(student) {
    const panel = container.querySelector('[data-student-panel]');
    const draft = draftFor(student);
    if (!panel) return draft;
    const value = (name) => panel.querySelector(`[name="${name}"]`)?.value || '';
    if (panel.querySelector('[name="absence_reason"]')) draft.absence_reason = value('absence_reason');
    if (panel.querySelector('[name="attendance_note"]')) draft.attendance_note = value('attendance_note');
    if (stage === 'details') {
      const part = (prefix) => {
        const select = panel.querySelector(`[name="${prefix}_surah_number"]`);
        const surah = SURAHS.find((item) => item.id === Number(select?.value));
        return {
          status: value(`${prefix}_status`),
          amount: value(`${prefix}_amount`),
          surah_number: Number(select?.value) || null,
          surah_name: surah?.name || '',
          juz: value(`${prefix}_juz`) ? Number(value(`${prefix}_juz`)) : null,
          position: value(`${prefix}_position`),
          ayah_from: value(`${prefix}_ayah_from`) ? Number(value(`${prefix}_ayah_from`)) : null,
          ayah_to: value(`${prefix}_ayah_to`) ? Number(value(`${prefix}_ayah_to`)) : null,
          grade: value(`${prefix}_grade`),
          score: Number(value(`${prefix}_score`) || 95),
        };
      };
      draft.hifz = part('hifz');
      draft.revision = part('revision');
      draft.performance_level = value('performance_level');
      draft.notes = value('notes');
      ['lesson', 'activity'].forEach((kind) => {
        const exists = value(`${kind}_exists`) === '1';
        const selected = value(`${kind}_schedule_plan_id`);
        const plan = (data.today_schedule || []).find((item) => item.id === Number(selected));
        draft.today_schedule[kind] = {
          exists,
          schedule_plan_id: exists && selected !== 'custom' ? Number(selected) || null : null,
          title: exists ? (plan?.title || value(`${kind}_title`)) : '',
        };
      });
    }
    drafts.set(student.id, draft);
    return draft;
  }

  function payloadFor(student, draft) {
    const attended = ['present', 'late'].includes(draft.attendance_status);
    return {
      student_id: student.id,
      center_id: centerId ? Number(centerId) : undefined,
      circle_id: circleId ? Number(circleId) : undefined,
      date,
      attendance_status: draft.attendance_status,
      attendance_note: draft.attendance_note,
      absence_reason: draft.absence_reason,
      hifz: attended ? draft.hifz : { status: '' },
      revision: attended ? draft.revision : { status: '' },
      performance_level: attended ? draft.performance_level : '',
      today_schedule: attended ? draft.today_schedule : {
        lesson: { exists: false, title: '', schedule_plan_id: null },
        activity: { exists: false, title: '', schedule_plan_id: null },
      },
      notes: draft.notes || '',
    };
  }

  async function saveCurrent(student, draft) {
    const order = data.students.map((item) => item.id);
    const currentIndex = order.indexOf(student.id);
    const result = await api.post('/daily-followup/bulk', {
      center_id: centerId ? Number(centerId) : undefined,
      circle_id: circleId ? Number(circleId) : undefined,
      date,
      records: [payloadFor(student, draft)],
    });
    if (result.errors?.length) throw new Error(result.errors[0].error);
    const saved = result.results?.[0];
    drafts.delete(student.id);
    await loadData();
    const remaining = data.students.filter((item) => !item.followup);
    const next = remaining.find((item) => order.indexOf(item.id) > currentIndex) || remaining[0];
    if (next) {
      selectedId = next.id;
      stage = 'attendance';
    } else {
      selectedId = null;
      stage = data.students.length ? 'summary' : 'students';
    }
    const notificationText = saved?.notifications?.length
      ? ` • حالة الإشعار: ${saved.notifications.map((item) => ({ sent: 'مقبول للإرسال', queued: 'في الانتظار', failed: 'فشل الإرسال', skipped: 'تم التخطي' }[item.status] || item.status)).join('، ')}`
      : saved?.changed ? ' • لم يُكرر الإشعار لتصحيح غير جوهري' : ' • لا تغييرات جديدة';
    showToast(`حُفظت متابعة ${student.full_name}${notificationText}`);
    render();
  }

  async function openHistory(studentId) {
    const result = await api.get(`/students/${studentId}/followup-history`);
    const gradeLabel = Object.fromEntries(GRADES);
    const partText = (part, done, notDone) => {
      if (!part?.status) return 'غير مسجل';
      if (part.status === 'not_done') return notDone;
      return `${done}: ${part.amount || `${part.surah_name} (${part.ayah_from}-${part.ayah_to})`}` +
        `${part.juz ? ` • الجزء ${part.juz}` : ''}` +
        `${part.position ? ` • ${part.position}` : ''}` +
        `${part.grade ? ` • ${gradeLabel[part.grade]} ${part.score ?? ''}%` : ''}`;
    };
    openModal({
      title: 'سجل المتابعة السابق',
      size: 'lg',
      bodyHtml: `
        <div class="history-head">
          ${studentFullName(result.student.full_name, 'daily-student-name')}
          <small>${escapeHtml(result.student.center_name || '')} • ${escapeHtml(result.student.circle_name || '')}</small>
          <div class="badge-row">
            <span class="badge badge-success">حاضر ${result.summary.present}</span>
            <span class="badge badge-danger">غائب ${result.summary.absent}</span>
            <span class="badge badge-warning">متأخر ${result.summary.late}</span>
            <span class="badge badge-info">مستأذن ${result.summary.excused}</span>
            <span class="badge badge-emerald">سمّع ${result.summary.hifz_done}</span>
            <span class="badge badge-gold">راجع ${result.summary.revision_done}</span>
          </div>
        </div>
        ${result.history.length ? `<div class="history-list">
          ${result.history.map((row) => `
            <article class="history-row">
              <div class="history-row-head">
                <strong>${formatDateAr(row.date)}</strong>
                <span class="badge badge-neutral">${ATTENDANCE_LABELS[row.attendance_status] || 'الحضور غير مسجل'}</span>
                ${isTeacher ? `<button type="button" class="btn btn-ghost btn-sm" data-edit-history="${row.date}">تعديل هذا اليوم</button>` : ''}
              </div>
              <p>${escapeHtml(partText(row.hifz, 'سمّع', 'لم يسمّع'))}</p>
              <p>${escapeHtml(partText(row.revision, 'راجع', 'لم يراجع'))}</p>
              ${row.today_schedule?.lesson?.exists ? `<p>درس اليوم: ${escapeHtml(row.today_schedule.lesson.title)}</p>` : ''}
              ${row.today_schedule?.activity?.exists ? `<p>نشاط اليوم: ${escapeHtml(row.today_schedule.activity.title)}</p>` : ''}
              ${row.absence_reason ? `<p>سبب الغياب/التأخر: ${escapeHtml(row.absence_reason)}</p>` : ''}
              ${row.notes ? `<p>ملاحظات المعلم: ${escapeHtml(row.notes)}</p>` : ''}
            </article>`).join('')}
        </div>` : '<div class="empty-state">لا يوجد سجل متابعة سابق.</div>'}
      `,
      onMount: (root, close) => {
        root.querySelectorAll('[data-edit-history]').forEach((button) =>
          button.addEventListener('click', async () => {
            date = button.dataset.editHistory;
            selectedId = studentId;
            drafts.delete(studentId);
            close();
            await loadData();
            stage = 'attendance';
            render();
          }));
      },
    });
  }

  function render() {
    const selected = selectedId ? studentById(selectedId) : null;
    if (selectedId && !selected) {
      selectedId = null;
      stage = 'students';
    }
    const allRecorded = data.students.length > 0 && data.summary.recorded >= data.students.length;
    if (stage === 'summary' && !allRecorded) stage = 'students';
    container.innerHTML = `
      <div class="section-header page-hero">
        <div>
          <span class="page-eyebrow">المتابعة اليومية ← المركز ← الحلقة ← الطلاب</span>
          <h2 class="section-title">المتابعة اليومية</h2>
          <p class="section-desc">اختر المركز ثم الحلقة، ثم اضغط اسم الطالب وسجّل حالته وانتقل تلقائيًا للتالي.</p>
        </div>
        <button type="button" class="btn btn-secondary" id="daily-statistics">${icons.barChart} الإحصائيات</button>
      </div>
      <div class="filter-bar hierarchy-filter daily-filter">
        <label>المركز
          <select class="form-control" id="daily-center">
            ${centers.map((center) => `<option value="${center.id}" ${center.id === Number(centerId) ? 'selected' : ''}>${escapeHtml(center.name)}</option>`).join('')}
          </select>
        </label>
        <label>الحلقة
          <select class="form-control" id="daily-circle">
            ${circles.map((circle) => `<option value="${circle.id}" ${circle.id === Number(circleId) ? 'selected' : ''}>${escapeHtml(circle.name)}</option>`).join('')}
          </select>
        </label>
        <label>التاريخ
          <input class="form-control" type="date" id="daily-date" value="${date}" />
        </label>
        <button type="button" class="btn btn-ghost" id="daily-planning">تخطيط الحلقة</button>
      </div>
      ${progressHtml()}
      ${alertsHtml()}
      ${stage === 'summary' ? summaryPanel()
        : selected && stage === 'details' ? detailsPanel(selected)
          : selected ? attendancePanel(selected)
            : studentTiles()}
    `;
    bind();
  }

  function bind() {
    container.querySelector('#daily-center')?.addEventListener('change', async (event) => {
      centerId = Number(event.target.value); circleId = ''; selectedId = null; stage = 'students'; drafts.clear();
      await loadData(); render();
    });
    container.querySelector('#daily-circle')?.addEventListener('change', async (event) => {
      circleId = Number(event.target.value); selectedId = null; stage = 'students'; drafts.clear();
      await loadData(); render();
    });
    container.querySelector('#daily-date')?.addEventListener('change', async (event) => {
      date = event.target.value || todayIso(); selectedId = null; stage = 'students'; drafts.clear();
      await loadData(); render();
    });
    container.querySelector('#daily-planning')?.addEventListener('click', () =>
      navigate('planning', { center_id: Number(centerId), circle_id: Number(circleId) }));
    container.querySelector('#daily-statistics')?.addEventListener('click', () =>
      navigate('statistics', { center_id: Number(centerId), circle_id: Number(circleId), date }));
    container.querySelectorAll('[data-open-student]').forEach((button) =>
      button.addEventListener('click', () => {
        selectedId = Number(button.dataset.openStudent);
        stage = 'attendance';
        render();
      }));
    container.querySelector('[data-back-students]')?.addEventListener('click', () => {
      const selected = selectedId ? studentById(selectedId) : null;
      if (selected) readPanel(selected);
      selectedId = null;
      stage = data.summary.recorded >= data.students.length && data.students.length ? 'summary' : 'students';
      render();
    });
    container.querySelector('[data-back-attendance]')?.addEventListener('click', () => {
      const selected = studentById(selectedId);
      if (selected) readPanel(selected);
      stage = 'attendance';
      render();
    });
    container.querySelectorAll('[data-history]').forEach((button) =>
      button.addEventListener('click', () => openHistory(Number(button.dataset.history))));
    container.querySelectorAll('[data-attendance-option]').forEach((button) =>
      button.addEventListener('click', async () => {
        const student = studentById(selectedId);
        if (!student || !isTeacher) return;
        const draft = readPanel(student);
        draft.attendance_status = button.dataset.attendanceOption;
        drafts.set(student.id, draft);
        if (['absent', 'excused'].includes(draft.attendance_status)) {
          button.disabled = true;
          try { await saveCurrent(student, draft); }
          catch (error) { showToast(error.message, 'error'); render(); }
        } else {
          stage = 'details';
          render();
        }
      }));
    container.querySelectorAll('[data-part-status]').forEach((button) =>
      button.addEventListener('click', () => {
        const fieldset = button.closest('[data-part]');
        const prefix = fieldset.dataset.part;
        fieldset.querySelector(`[name="${prefix}_status"]`).value = button.dataset.partStatus;
        button.parentElement.querySelectorAll('.daily-toggle').forEach((item) =>
          item.classList.toggle('active', item === button));
        fieldset.querySelector('[data-part-details]').hidden = button.dataset.partStatus !== 'done';
      }));
    container.querySelectorAll('[data-schedule-exists]').forEach((button) =>
      button.addEventListener('click', () => {
        const fieldset = button.closest('[data-schedule-kind]');
        const kind = fieldset.dataset.scheduleKind;
        fieldset.querySelector(`[name="${kind}_exists"]`).value = button.dataset.scheduleExists;
        button.parentElement.querySelectorAll('.daily-toggle').forEach((item) =>
          item.classList.toggle('active', item === button));
        fieldset.querySelector('[data-schedule-details]').hidden = button.dataset.scheduleExists !== '1';
      }));
    container.querySelectorAll('select[name$="_schedule_plan_id"]').forEach((select) =>
      select.addEventListener('change', () => {
        const fieldset = select.closest('[data-schedule-kind]');
        fieldset.querySelector('[data-schedule-custom]').hidden = select.value !== 'custom';
      }));
    container.querySelectorAll('select[name$="_surah_number"]').forEach((select) =>
      select.addEventListener('change', () => {
        const prefix = select.name.replace('_surah_number', '');
        const surah = SURAHS.find((item) => item.id === Number(select.value));
        const panel = select.closest('[data-student-panel]');
        if (surah) {
          panel.querySelector(`[name="${prefix}_juz"]`).value = surah.juz;
          const ayahTo = panel.querySelector(`[name="${prefix}_ayah_to"]`);
          ayahTo.max = surah.ayahs;
          if (Number(ayahTo.value) > surah.ayahs) ayahTo.value = surah.ayahs;
        }
      }));
    container.querySelector('[data-save-current]')?.addEventListener('click', async (event) => {
      const student = studentById(selectedId);
      if (!student) return;
      const draft = readPanel(student);
      if (!draft.hifz.status || !draft.revision.status) {
        showToast('حدد هل سمّع وهل راجع أولًا', 'error');
        return;
      }
      for (const [part, label] of [[draft.hifz, 'التسميع'], [draft.revision, 'المراجعة']]) {
        if (part.status === 'done' && !part.amount.trim()) {
          showToast(`اكتب مقدار ${label}`, 'error');
          return;
        }
      }
      for (const [kind, label] of [['lesson', 'الدرس'], ['activity', 'النشاط']]) {
        const item = draft.today_schedule[kind];
        if (item.exists && !item.schedule_plan_id && !item.title.trim()) {
          showToast(`اكتب اسم ${label} أو اختره من التخطيط`, 'error');
          return;
        }
      }
      event.currentTarget.disabled = true;
      try { await saveCurrent(student, draft); }
      catch (error) { showToast(error.message, 'error'); render(); }
    });
  }

  await loadData();
  if (ctx.student_id && studentById(ctx.student_id)) {
    selectedId = Number(ctx.student_id);
    stage = 'attendance';
  }
  render();
}
