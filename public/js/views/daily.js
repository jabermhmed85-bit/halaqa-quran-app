import { api } from '../api.js';
import {
  escapeHtml, formatDateAr, icons, openModal, showToast, studentFullName, todayIso,
} from '../ui.js';
import { SURAHS } from '../surahs-data.js';

const ATTENDANCE = [
  ['present', 'حاضر'], ['absent', 'غائب'], ['late', 'متأخر'], ['excused', 'مستأذن'],
];
const GRADES = [
  ['excellent', 'ممتاز'], ['very_good', 'جيد جداً'], ['good', 'جيد'], ['needs_review', 'يحتاج إعادة'],
];

function surahOptions(selectedId) {
  return SURAHS.map((surah) =>
    `<option value="${surah.id}" data-juz="${surah.juz}" ${surah.id === Number(selectedId) ? 'selected' : ''}>${surah.id}. ${escapeHtml(surah.name)}</option>`
  ).join('');
}

function partFields(student, prefix, title, doneLabel, notDoneLabel) {
  const part = student.followup?.[prefix] || {};
  const plan = student.active_plans?.find((item) =>
    prefix === 'hifz' ? item.type === 'hifz' : item.type === 'revision');
  const selectedSurah = SURAHS.find((surah) => surah.id === Number(part.surah_number)) ||
    SURAHS.find((surah) => surah.name === student.current_surah) || SURAHS[77];
  return `
    <fieldset class="daily-part" data-part="${prefix}">
      <legend>${title}</legend>
      ${plan ? `<p class="daily-plan-target">المطلوب في التخطيط: <strong>${escapeHtml(plan.daily_target)}</strong> • ${escapeHtml(plan.surah_from)} ← ${escapeHtml(plan.surah_to)}</p>` : ''}
      <div class="daily-toggle-group" role="group" aria-label="${title}">
        <button type="button" class="daily-toggle ${part.status === 'done' ? 'active' : ''}" data-part-status="done">${doneLabel}</button>
        <button type="button" class="daily-toggle ${part.status === 'not_done' ? 'active danger' : ''}" data-part-status="not_done">${notDoneLabel}</button>
      </div>
      <input type="hidden" name="${prefix}_status" value="${escapeHtml(part.status || '')}" />
      <div class="daily-part-details form-grid">
        <div class="form-group"><label class="form-label">المقدار</label>
          <input class="form-control" name="${prefix}_amount" value="${escapeHtml(part.amount || '')}" placeholder="مثال: وجه واحد / خمس آيات" /></div>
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

export async function renderDailyView(container, ctx) {
  const { user, navigate } = ctx;
  const isTeacher = user.role === 'teacher';
  const centers = await api.get('/centers');
  let centerId = ctx.center_id || centers[0]?.id || '';
  let circles = [];
  let circleId = ctx.circle_id || '';
  let date = ctx.date || todayIso();
  let data = null;

  async function loadCircles() {
    circles = centerId ? await api.get(`/circles?center_id=${centerId}`) : [];
    if (!circles.some((circle) => circle.id === Number(circleId))) {
      circleId = circles[0]?.id || '';
    }
  }

  async function loadData() {
    const params = new URLSearchParams({ date });
    if (centerId) params.set('center_id', centerId);
    if (circleId) params.set('circle_id', circleId);
    data = await api.get(`/daily-followup?${params.toString()}`);
  }

  function studentCard(student) {
    const followup = student.followup || {};
    return `
      <article class="card daily-student-card" data-student-card="${student.id}">
        <div class="daily-student-head">
          <div class="daily-student-identity">
            ${studentFullName(student.full_name, 'daily-student-name')}
            <small>${escapeHtml(student.center_name || '')} • ${escapeHtml(student.circle_name || 'بدون حلقة')} • ${escapeHtml(student.level || '')}</small>
          </div>
          <div class="card-actions">
            ${followup.id ? '<span class="badge badge-success">مسجلة</span>' : '<span class="badge badge-warning">غير مسجلة</span>'}
            <button type="button" class="btn btn-ghost btn-sm" data-history="${student.id}">السجل السابق</button>
          </div>
        </div>
        <div class="daily-attendance">
          <strong>الحضور والانضباط</strong>
          <div class="daily-toggle-group attendance-toggles">
            ${ATTENDANCE.map(([value, label]) => `
              <button type="button" class="daily-toggle ${followup.attendance_status === value ? 'active' : ''}"
                data-attendance-status="${value}" ${isTeacher ? '' : 'disabled'}>${label}</button>`).join('')}
          </div>
          <input type="hidden" name="attendance_status" value="${escapeHtml(followup.attendance_status || '')}" />
        </div>
        <div class="daily-parts">
          ${partFields(student, 'hifz', 'متابعة التسميع والحفظ الجديد', 'سمّع', 'لم يسمّع')}
          ${partFields(student, 'revision', 'متابعة المراجعة', 'راجع', 'لم يراجع')}
        </div>
        <div class="form-grid daily-notes-grid">
          <div class="form-group"><label class="form-label">سبب الغياب أو التأخر</label>
            <input class="form-control" name="absence_reason" value="${escapeHtml(followup.absence_reason || '')}" ${isTeacher ? '' : 'readonly'} /></div>
          <div class="form-group"><label class="form-label">ملاحظة الحضور</label>
            <input class="form-control" name="attendance_note" value="${escapeHtml(followup.attendance_note || '')}" ${isTeacher ? '' : 'readonly'} /></div>
          <div class="form-group full"><label class="form-label">ملاحظات المعلم</label>
            <textarea class="form-control" name="notes" rows="2" ${isTeacher ? '' : 'readonly'}>${escapeHtml(followup.notes || '')}</textarea></div>
        </div>
        ${isTeacher ? `<div class="daily-card-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-save-one="${student.id}">${icons.check} حفظ هذا الطالب</button>
        </div>` : ''}
      </article>`;
  }

  function readCard(card) {
    const value = (name) => card.querySelector(`[name="${name}"]`)?.value || '';
    const part = (prefix) => {
      const select = card.querySelector(`[name="${prefix}_surah_number"]`);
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
    return {
      student_id: Number(card.dataset.studentCard),
      center_id: centerId ? Number(centerId) : undefined,
      circle_id: circleId ? Number(circleId) : undefined,
      date,
      attendance_status: value('attendance_status'),
      attendance_note: value('attendance_note'),
      absence_reason: value('absence_reason'),
      hifz: part('hifz'),
      revision: part('revision'),
      notes: value('notes'),
    };
  }

  async function saveRecords(records) {
    const result = await api.post('/daily-followup/bulk', {
      center_id: centerId ? Number(centerId) : undefined,
      circle_id: circleId ? Number(circleId) : undefined,
      date,
      records,
    });
    if (result.errors?.length) {
      showToast(result.errors[0].error, 'error');
    } else if (result.saved) {
      showToast(`تم حفظ متابعة ${result.saved} طالب وتحديث الإحصائيات والإشعارات`);
    } else {
      showToast('لا توجد تغييرات جديدة؛ لم تُكرر الإشعارات');
    }
    await render();
  }

  async function openHistory(studentId) {
    const result = await api.get(`/students/${studentId}/followup-history`);
    const attendanceLabel = Object.fromEntries(ATTENDANCE);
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
                <span class="badge badge-neutral">${attendanceLabel[row.attendance_status] || 'الحضور غير مسجل'}</span>
                ${isTeacher ? `<button type="button" class="btn btn-ghost btn-sm" data-edit-history="${row.date}">تعديل هذا اليوم</button>` : ''}
              </div>
              <p>${escapeHtml(partText(row.hifz, 'سمّع', 'لم يسمّع'))}</p>
              <p>${escapeHtml(partText(row.revision, 'راجع', 'لم يراجع'))}</p>
              ${row.absence_reason ? `<p>سبب الغياب/التأخر: ${escapeHtml(row.absence_reason)}</p>` : ''}
              ${row.notes ? `<p>ملاحظات المعلم: ${escapeHtml(row.notes)}</p>` : ''}
            </article>`).join('')}
        </div>` : '<div class="empty-state">لا يوجد سجل متابعة سابق.</div>'}
      `,
      onMount: (root, close) => {
        root.querySelectorAll('[data-edit-history]').forEach((button) =>
          button.addEventListener('click', () => {
            date = button.dataset.editHistory;
            close();
            render();
          }));
      },
    });
  }

  async function render() {
    await loadCircles();
    await loadData();
    const summary = data.summary || {};
    container.innerHTML = `
      <div class="section-header page-hero">
        <div>
          <span class="page-eyebrow">المركز ← الحلقة ← الطلاب</span>
          <h2 class="section-title">المتابعة اليومية</h2>
          <p class="section-desc">سجّل الحضور والتسميع والمراجعة لجميع طلاب الحلقة من الجوال، ثم احفظ مرة واحدة.</p>
        </div>
        ${isTeacher ? `<button type="button" class="btn btn-primary" id="save-all-daily" ${data.students.length ? '' : 'disabled'}>${icons.check} حفظ متابعة الحلقة</button>` : ''}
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
      <div class="planning-overview-stats daily-summary">
        <div><span>الطلاب</span><strong>${summary.total || 0}</strong></div>
        <div><span>سُجلت متابعتهم</span><strong>${summary.recorded || 0}</strong></div>
        <div><span>حاضر / غائب</span><strong>${summary.present || 0} / ${summary.absent || 0}</strong></div>
        <div><span>سمّع / راجع</span><strong>${summary.hifz_done || 0} / ${summary.revision_done || 0}</strong></div>
      </div>
      ${data.students.length
        ? `<div class="daily-student-list">${data.students.map(studentCard).join('')}</div>`
        : `<div class="card empty-state"><h4>لا يوجد طلاب في هذه الحلقة</h4><p>اختر مركزًا وحلقة فيهما طلاب، أو أضف الطلاب من قسم الطلاب.</p></div>`}
      ${isTeacher && data.students.length ? `
        <div class="daily-save-bar">
          <span>${escapeHtml(data.center?.name || '')} • ${escapeHtml(data.circle?.name || '')} • ${formatDateAr(date)}</span>
          <button type="button" class="btn btn-primary" id="save-all-daily-bottom">${icons.check} حفظ الكل</button>
        </div>` : ''}
    `;
    bind();
  }

  function bind() {
    container.querySelector('#daily-center')?.addEventListener('change', (event) => {
      centerId = Number(event.target.value);
      circleId = '';
      render();
    });
    container.querySelector('#daily-circle')?.addEventListener('change', (event) => {
      circleId = Number(event.target.value);
      render();
    });
    container.querySelector('#daily-date')?.addEventListener('change', (event) => {
      date = event.target.value || todayIso();
      render();
    });
    container.querySelector('#daily-planning')?.addEventListener('click', () =>
      navigate('planning', { center_id: Number(centerId), circle_id: Number(circleId) }));
    container.querySelectorAll('[data-attendance-status]').forEach((button) =>
      button.addEventListener('click', () => {
        const card = button.closest('[data-student-card]');
        card.querySelector('[name="attendance_status"]').value = button.dataset.attendanceStatus;
        button.parentElement.querySelectorAll('.daily-toggle').forEach((item) =>
          item.classList.toggle('active', item === button));
      }));
    container.querySelectorAll('[data-part-status]').forEach((button) =>
      button.addEventListener('click', () => {
        const fieldset = button.closest('[data-part]');
        const prefix = fieldset.dataset.part;
        fieldset.querySelector(`[name="${prefix}_status"]`).value = button.dataset.partStatus;
        button.parentElement.querySelectorAll('.daily-toggle').forEach((item) =>
          item.classList.toggle('active', item === button));
      }));
    container.querySelectorAll('select[name$="_surah_number"]').forEach((select) =>
      select.addEventListener('change', () => {
        const prefix = select.name.replace('_surah_number', '');
        const surah = SURAHS.find((item) => item.id === Number(select.value));
        const card = select.closest('[data-student-card]');
        if (surah) {
          card.querySelector(`[name="${prefix}_juz"]`).value = surah.juz;
          const ayahTo = card.querySelector(`[name="${prefix}_ayah_to"]`);
          ayahTo.max = surah.ayahs;
          if (Number(ayahTo.value) > surah.ayahs) ayahTo.value = surah.ayahs;
        }
      }));
    const saveAll = async () => {
      const records = [...container.querySelectorAll('[data-student-card]')].map(readCard)
        .filter((record) => record.attendance_status || record.hifz.status ||
          record.revision.status || record.notes);
      if (!records.length) {
        showToast('حدد الحضور أو التسميع أو المراجعة أولًا', 'error');
        return;
      }
      try { await saveRecords(records); } catch (error) { showToast(error.message, 'error'); }
    };
    container.querySelector('#save-all-daily')?.addEventListener('click', saveAll);
    container.querySelector('#save-all-daily-bottom')?.addEventListener('click', saveAll);
    container.querySelectorAll('[data-save-one]').forEach((button) =>
      button.addEventListener('click', async () => {
        try {
          await saveRecords([readCard(button.closest('[data-student-card]'))]);
        } catch (error) { showToast(error.message, 'error'); }
      }));
    container.querySelectorAll('[data-history]').forEach((button) =>
      button.addEventListener('click', () => openHistory(Number(button.dataset.history))));
  }

  await render();
  if (ctx.student_id) await openHistory(Number(ctx.student_id));
}
