import { api } from '../api.js';
import {
  escapeHtml,
  todayIso,
  formatDateAr,
  PLAN_TYPE_LABELS,
  PLAN_STATUS_LABELS,
  icons,
  openModal,
  showToast,
} from '../ui.js';
import { SURAHS } from '../surahs-data.js';

const SCHEDULE_STATUSES = {
  planned: 'مخطط',
  done: 'منفذ',
  postponed: 'مؤجل',
  cancelled: 'ملغي',
};

function surahOptions(selectedIndex = 0) {
  return SURAHS.map((s, idx) =>
    `<option value="${escapeHtml(s.name)}" ${idx === selectedIndex ? 'selected' : ''}>${s.id}. ${escapeHtml(s.name)}</option>`
  ).join('');
}

function studySection(kind, number, title, description, checked) {
  const end = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  return `
    <section class="planning-form-section" data-planning-section="${kind}">
      <label class="planning-section-toggle">
        <span class="planning-step">${number}</span>
        <span><strong>${title}</strong><small>${description}</small></span>
        <input type="checkbox" name="${kind}_enabled" ${checked ? 'checked' : ''} />
      </label>
      <div class="planning-section-body form-grid">
        <div class="form-group full">
          <label class="form-label">عنوان ${title}</label>
          <input class="form-control" name="${kind}_title" placeholder="${kind === 'hifz' ? 'مثال: إتمام جزء عمّ' : 'مثال: تثبيت جزء تبارك'}" />
        </div>
        <div class="form-group">
          <label class="form-label">الهدف اليومي</label>
          <input class="form-control" name="${kind}_daily_target" placeholder="وجه واحد يوميًا" />
        </div>
        <div class="form-group">
          <label class="form-label">من سورة</label>
          <select class="form-control" name="${kind}_surah_from">${surahOptions(0)}</select>
        </div>
        <div class="form-group">
          <label class="form-label">إلى سورة</label>
          <select class="form-control" name="${kind}_surah_to">${surahOptions(1)}</select>
        </div>
        <div class="form-group">
          <label class="form-label">تاريخ البدء</label>
          <input class="form-control" type="date" name="${kind}_start_date" value="${todayIso()}" />
        </div>
        <div class="form-group">
          <label class="form-label">تاريخ الإنجاز المتوقع</label>
          <input class="form-control" type="date" name="${kind}_end_date" value="${end}" />
        </div>
        <div class="form-group full">
          <label class="form-label">ملاحظات وإرشادات</label>
          <textarea class="form-control" name="${kind}_notes" rows="2"></textarea>
        </div>
      </div>
    </section>`;
}

function scheduleSection(kind, number, title, description) {
  return `
    <section class="planning-form-section" data-planning-section="${kind}">
      <label class="planning-section-toggle">
        <span class="planning-step">${number}</span>
        <span><strong>${title}</strong><small>${description}</small></span>
        <input type="checkbox" name="${kind}_enabled" />
      </label>
      <div class="planning-section-body form-grid">
        <div class="form-group full">
          <label class="form-label">${kind === 'lesson' ? 'اسم الدرس' : 'اسم النشاط'}</label>
          <input class="form-control" name="${kind}_title" />
        </div>
        <div class="form-group">
          <label class="form-label">التاريخ</label>
          <input class="form-control" type="date" name="${kind}_date" value="${todayIso()}" />
        </div>
        <div class="form-group">
          <label class="form-label">المكان</label>
          <input class="form-control" name="${kind}_place" />
        </div>
        <div class="form-group">
          <label class="form-label">العدد المستهدف</label>
          <input class="form-control" type="number" min="0" step="1" name="${kind}_target_count" />
        </div>
        <div class="form-group">
          <label class="form-label">حالة التنفيذ</label>
          <select class="form-control" name="${kind}_status">
            ${Object.entries(SCHEDULE_STATUSES).map(([value, label]) =>
              `<option value="${value}">${label}</option>`).join('')}
          </select>
        </div>
        <div class="form-group full">
          <label class="form-label">المحتوى / ملاحظات</label>
          <textarea class="form-control" name="${kind}_notes" rows="2"></textarea>
        </div>
      </div>
    </section>`;
}

export async function renderPlanningView(container, ctx) {
  const { user, navigate } = ctx;
  const isTeacher = user.role === 'teacher';
  const [data, students, circles] = await Promise.all([
    api.get('/planning'),
    api.get('/students'),
    api.get('/circles'),
  ]);
  let filter = 'all';

  function openUnifiedForm() {
    openModal({
      title: 'إنشاء تخطيط جديد',
      size: 'lg',
      bodyHtml: `
        <form id="unified-planning-form" class="unified-planning-form">
          <p class="section-desc">املأ الأقسام المطلوبة بالترتيب ثم احفظها مرة واحدة ضمن خطة واحدة.</p>
          <div class="form-grid planning-common-fields">
            <div class="form-group">
              <label class="form-label">الطالب</label>
              <select class="form-control" name="student_id">
                <option value="">اختر الطالب</option>
                ${students.map((s) => `<option value="${s.id}" data-circle="${s.circle_id || ''}">${escapeHtml(s.full_name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">الحلقة</label>
              <select class="form-control" name="circle_id">
                <option value="">جميع الحلقات / حلقة الطالب</option>
                ${circles.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group full">
              <label class="form-label">عنوان التخطيط العام</label>
              <input class="form-control" name="title" placeholder="مثال: تخطيط شهر رجب" />
            </div>
          </div>
          ${studySection('hifz', 1, 'خطة الحفظ', 'المقدار الجديد والهدف اليومي', true)}
          ${studySection('revision', 2, 'خطة المراجعة', 'التثبيت والمراجعة دون الخروج من النموذج', true)}
          ${scheduleSection('lesson', 3, 'خطة الدروس', 'الدرس ومحتواه وموعد تنفيذه')}
          ${scheduleSection('activity', 4, 'خطة الأنشطة', 'النشاط وموعد تنفيذه')}
          <div class="modal-footer planning-form-footer">
            <button type="button" class="btn btn-secondary" id="planning-cancel">إلغاء</button>
            <button type="submit" class="btn btn-primary">${icons.check} حفظ التخطيط كاملًا</button>
          </div>
        </form>`,
      onMount: (root, close) => {
        const form = root.querySelector('#unified-planning-form');
        const syncSections = () => {
          form.querySelectorAll('[data-planning-section]').forEach((section) => {
            const enabled = section.querySelector('input[type="checkbox"]').checked;
            section.classList.toggle('is-disabled', !enabled);
            section.querySelectorAll('.planning-section-body input, .planning-section-body select, .planning-section-body textarea')
              .forEach((field) => { field.disabled = !enabled; });
          });
        };
        form.querySelectorAll('input[type="checkbox"]').forEach((box) =>
          box.addEventListener('change', syncSections));
        syncSections();
        form.querySelector('[name="student_id"]').addEventListener('change', (event) => {
          const circleId = event.target.selectedOptions[0]?.dataset.circle;
          if (circleId) form.querySelector('[name="circle_id"]').value = circleId;
        });
        root.querySelector('#planning-cancel').addEventListener('click', close);
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = Object.fromEntries(new FormData(form).entries());
          const study = (kind) => values[`${kind}_enabled`] ? {
            enabled: true,
            title: values[`${kind}_title`],
            daily_target: values[`${kind}_daily_target`],
            surah_from: values[`${kind}_surah_from`],
            surah_to: values[`${kind}_surah_to`],
            start_date: values[`${kind}_start_date`],
            end_date: values[`${kind}_end_date`],
            notes: values[`${kind}_notes`],
          } : null;
          const schedule = (kind) => values[`${kind}_enabled`] ? {
            enabled: true,
            title: values[`${kind}_title`],
            date: values[`${kind}_date`],
            place: values[`${kind}_place`],
            target_count: values[`${kind}_target_count`],
            status: values[`${kind}_status`],
            notes: values[`${kind}_notes`],
            circle_id: values.circle_id || undefined,
          } : null;
          try {
            await api.post('/planning', {
              title: values.title,
              student_id: values.student_id || undefined,
              circle_id: values.circle_id || undefined,
              hifz: study('hifz'),
              revision: study('revision'),
              lesson: schedule('lesson'),
              activity: schedule('activity'),
            });
            showToast('تم حفظ التخطيط كاملًا وإشعار المعنيين مرة واحدة');
            close();
            renderPlanningView(container, ctx);
          } catch (error) {
            showToast(error.message, 'error');
          }
        });
      },
    });
  }

  function planCard(plan) {
    const type = PLAN_TYPE_LABELS[plan.type] || { label: plan.type, badge: 'badge-neutral' };
    const status = PLAN_STATUS_LABELS[plan.status] || { label: plan.status, badge: 'badge-neutral' };
    return `
      <article class="card planning-card">
        <div class="planning-card-head">
          <div>
            <div class="badge-row"><span class="badge ${type.badge}">${type.label}</span><span class="badge ${status.badge}">${status.label}</span></div>
            <h3>${escapeHtml(plan.title)}</h3>
            <p>${escapeHtml(plan.student_name)}${plan.circle_name ? ` • ${escapeHtml(plan.circle_name)}` : ''}</p>
            ${plan.planning_title ? `<small>ضمن: ${escapeHtml(plan.planning_title)}</small>` : ''}
          </div>
          ${isTeacher ? `<button type="button" class="icon-btn danger-icon" data-delete-plan="${plan.id}" title="حذف">${icons.trash}</button>` : ''}
        </div>
        <div class="planning-meta">
          <span><strong>النطاق</strong>${escapeHtml(plan.surah_from)} ← ${escapeHtml(plan.surah_to)}</span>
          <span><strong>الهدف اليومي</strong>${escapeHtml(plan.daily_target)}</span>
          <span><strong>من</strong>${formatDateAr(plan.start_date)}</span>
          <span><strong>إلى</strong>${formatDateAr(plan.end_date)}</span>
        </div>
        ${plan.notes ? `<p class="planning-notes">${escapeHtml(plan.notes)}</p>` : ''}
        <div class="planning-progress">
          <div><span>نسبة الإنجاز</span><strong id="plan-pct-${plan.id}">${plan.progress_percent}%</strong></div>
          <div class="progress-track"><div class="progress-fill" id="plan-bar-${plan.id}" style="width:${plan.progress_percent}%"></div></div>
          <div class="planning-progress-actions">
            <input type="range" min="0" max="100" step="5" value="${plan.progress_percent}" data-plan-range="${plan.id}" aria-label="نسبة الإنجاز" />
            <button type="button" class="btn btn-secondary btn-sm" data-save-plan="${plan.id}">تحديث</button>
          </div>
        </div>
      </article>`;
  }

  function scheduleCard(item) {
    return `
      <article class="card planning-card schedule-card">
        <div class="planning-card-head">
          <div>
            <div class="badge-row">
              <span class="badge ${item.kind === 'lesson' ? 'badge-info' : 'badge-gold'}">${item.kind === 'lesson' ? 'درس' : 'نشاط'}</span>
              <span class="badge ${item.status === 'done' ? 'badge-success' : item.status === 'cancelled' ? 'badge-danger' : 'badge-warning'}">${SCHEDULE_STATUSES[item.status]}</span>
            </div>
            <h3>${escapeHtml(item.title)}</h3>
            <p>${escapeHtml(item.circle_name || 'جميع الحلقات')}${item.student_name ? ` • ${escapeHtml(item.student_name)}` : ''}</p>
            ${item.planning_title ? `<small>ضمن: ${escapeHtml(item.planning_title)}</small>` : ''}
          </div>
          ${isTeacher ? `<div class="card-actions">
            <button type="button" class="icon-btn" data-edit-schedule="${item.id}" title="تعديل">${icons.edit}</button>
            <button type="button" class="icon-btn danger-icon" data-delete-schedule="${item.id}" title="حذف">${icons.trash}</button>
          </div>` : ''}
        </div>
        <div class="planning-meta">
          <span><strong>الموعد المخطط</strong>${formatDateAr(item.date)}</span>
          <span><strong>المكان</strong>${escapeHtml(item.place)}</span>
          <span><strong>المستهدف</strong>${item.target_count ?? '—'}</span>
          <span><strong>المشاركون</strong>${item.participants_count ?? '—'}</span>
        </div>
        ${item.notes ? `<p class="planning-notes">${escapeHtml(item.notes)}</p>` : ''}
        ${isTeacher ? `<button type="button" class="btn btn-ghost btn-sm" data-open-executed>متابعة التنفيذ في «المنفذ»</button>` : ''}
      </article>`;
  }

  function render() {
    const studyPlans = data.plans.filter((p) =>
      filter === 'all' || p.type === filter || (filter === 'revision' && p.type === 'tilawah'));
    const schedule = data.schedule_plans.filter((p) =>
      filter === 'all' || p.kind === filter);
    container.innerHTML = `
      <div class="section-header page-hero">
        <div>
          <span class="page-eyebrow">الحفظ • المراجعة • الدروس • الأنشطة</span>
          <h2 class="section-title">التخطيط</h2>
          <p class="section-desc">كل أنواع التخطيط في مكان واحد، مع ربط الدروس والأنشطة بحالة تنفيذها.</p>
        </div>
        ${isTeacher ? `<button type="button" class="btn btn-primary" id="add-planning">${icons.plus} تخطيط جديد</button>` : ''}
      </div>
      <div class="planning-summary">
        <button type="button" data-filter="hifz"><span>خطط الحفظ</span><strong>${data.summary.hifz}</strong></button>
        <button type="button" data-filter="revision"><span>خطط المراجعة</span><strong>${data.summary.revision}</strong></button>
        <button type="button" data-filter="lesson"><span>الدروس</span><strong>${data.summary.lessons}</strong></button>
        <button type="button" data-filter="activity"><span>الأنشطة</span><strong>${data.summary.activities}</strong></button>
        ${isTeacher ? `<button type="button" data-open-executed><span>المنفذ</span><strong>${data.summary.executed}</strong></button>` : ''}
      </div>
      <div class="view-tabs planning-tabs" role="tablist">
        ${[['all', 'الكل'], ['hifz', 'الحفظ'], ['revision', 'المراجعة'], ['lesson', 'الدروس'], ['activity', 'الأنشطة']]
          .map(([value, label]) => `<button type="button" class="view-tab ${filter === value ? 'active' : ''}" data-filter="${value}">${label}</button>`).join('')}
      </div>
      ${studyPlans.length || schedule.length ? `
        <div class="planning-grid">
          ${studyPlans.map(planCard).join('')}
          ${schedule.map(scheduleCard).join('')}
        </div>` : `<div class="card empty-state"><h4>لا توجد عناصر في هذا القسم بعد</h4><p>${isTeacher ? 'أنشئ تخطيطًا واحدًا يجمع الحفظ والمراجعة والدروس والأنشطة.' : 'ستظهر خططك هنا عند إضافتها.'}</p></div>`}
    `;
    bind();
  }

  function openScheduleEdit(item) {
    openModal({
      title: `تعديل ${item.kind === 'lesson' ? 'الدرس' : 'النشاط'}`,
      bodyHtml: `
        <form id="schedule-edit-form" class="form-grid">
          <div class="form-group full"><label class="form-label">الاسم</label><input class="form-control" name="title" required value="${escapeHtml(item.title)}" /></div>
          <div class="form-group"><label class="form-label">التاريخ</label><input class="form-control" type="date" name="date" required value="${escapeHtml(item.date)}" /></div>
          <div class="form-group"><label class="form-label">المكان</label><input class="form-control" name="place" required value="${escapeHtml(item.place)}" /></div>
          <div class="form-group"><label class="form-label">الحلقة</label><select class="form-control" name="circle_id">
            <option value="">جميع الحلقات</option>
            ${circles.map((c) => `<option value="${c.id}" ${item.circle_id === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          </select></div>
          <div class="form-group"><label class="form-label">حالة التنفيذ</label><select class="form-control" name="status">
            ${Object.entries(SCHEDULE_STATUSES).map(([value, label]) => `<option value="${value}" ${item.status === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select></div>
          <div class="form-group"><label class="form-label">العدد المستهدف</label><input class="form-control" type="number" min="0" name="target_count" value="${item.target_count ?? ''}" /></div>
          <div class="form-group"><label class="form-label">عدد المشاركين</label><input class="form-control" type="number" min="0" name="participants_count" value="${item.participants_count ?? ''}" /></div>
          <div class="form-group full"><label class="form-label">ملاحظات / أسباب التعثر</label><textarea class="form-control" name="notes">${escapeHtml(item.notes || '')}</textarea></div>
          <div class="modal-footer form-group full">
            <button type="button" class="btn btn-secondary" id="schedule-cancel">إلغاء</button>
            <button type="submit" class="btn btn-primary">حفظ</button>
          </div>
        </form>`,
      onMount: (root, close) => {
        root.querySelector('#schedule-cancel').addEventListener('click', close);
        root.querySelector('#schedule-edit-form').addEventListener('submit', async (event) => {
          event.preventDefault();
          try {
            await api.put(`/schedule-plans/${item.id}`, {
              ...Object.fromEntries(new FormData(event.target).entries()),
              kind: item.kind,
              planning_group_id: item.planning_group_id,
            });
            showToast('تم حفظ التعديل');
            close();
            renderPlanningView(container, ctx);
          } catch (error) { showToast(error.message, 'error'); }
        });
      },
    });
  }

  function bind() {
    container.querySelector('#add-planning')?.addEventListener('click', openUnifiedForm);
    container.querySelectorAll('[data-filter]').forEach((button) =>
      button.addEventListener('click', () => { filter = button.dataset.filter; render(); }));
    container.querySelectorAll('[data-open-executed]').forEach((button) =>
      button.addEventListener('click', () => navigate('executed')));
    container.querySelectorAll('[data-plan-range]').forEach((input) =>
      input.addEventListener('input', () => {
        container.querySelector(`#plan-pct-${input.dataset.planRange}`).textContent = `${input.value}%`;
        container.querySelector(`#plan-bar-${input.dataset.planRange}`).style.width = `${input.value}%`;
      }));
    container.querySelectorAll('[data-save-plan]').forEach((button) =>
      button.addEventListener('click', async () => {
        const range = container.querySelector(`[data-plan-range="${button.dataset.savePlan}"]`);
        try {
          await api.put(`/plans/${button.dataset.savePlan}`, { progress_percent: Number(range.value) });
          showToast('تم تحديث نسبة الإنجاز');
          renderPlanningView(container, ctx);
        } catch (error) { showToast(error.message, 'error'); }
      }));
    container.querySelectorAll('[data-delete-plan]').forEach((button) =>
      button.addEventListener('click', async () => {
        if (!confirm('هل تريد حذف هذه الخطة؟')) return;
        try {
          await api.del(`/plans/${button.dataset.deletePlan}`);
          showToast('تم حذف الخطة');
          renderPlanningView(container, ctx);
        } catch (error) { showToast(error.message, 'error'); }
      }));
    container.querySelectorAll('[data-edit-schedule]').forEach((button) =>
      button.addEventListener('click', () =>
        openScheduleEdit(data.schedule_plans.find((item) => item.id === Number(button.dataset.editSchedule)))));
    container.querySelectorAll('[data-delete-schedule]').forEach((button) =>
      button.addEventListener('click', async () => {
        if (!confirm('هل تريد حذف هذا السجل؟')) return;
        try {
          await api.del(`/schedule-plans/${button.dataset.deleteSchedule}`);
          showToast('تم الحذف');
          renderPlanningView(container, ctx);
        } catch (error) { showToast(error.message, 'error'); }
      }));
  }

  render();
}

export async function renderExecutedView(container, ctx) {
  const data = await api.get('/executed');
  let kind = 'all';
  let status = 'all';
  let search = '';

  function render() {
    const items = data.items.filter((item) =>
      (kind === 'all' || item.kind === kind) &&
      (status === 'all' || item.status === status) &&
      `${item.title} ${item.circle_name || ''} ${item.planning_title || ''} ${item.student_name || ''}`
        .toLowerCase().includes(search.toLowerCase()));
    container.innerHTML = `
      <div class="section-header page-hero">
        <div>
          <span class="page-eyebrow">الدروس والأنشطة المخططة وحالة تنفيذها</span>
          <h2 class="section-title">المنفذ</h2>
          <p class="section-desc">تابع ما نُفذ فعليًا وما بقي مخططًا أو مؤجلًا، دون إعادة إدخال البيانات.</p>
        </div>
        <button type="button" class="btn btn-primary" id="go-planning">${icons.plus} تخطيط جديد</button>
      </div>
      <div class="planning-summary executed-summary">
        <button type="button" data-status-filter="all"><span>كل المخطط</span><strong>${data.summary.total}</strong></button>
        <button type="button" data-status-filter="done"><span>منفذ</span><strong>${data.summary.done}</strong></button>
        <button type="button" data-status-filter="planned"><span>بانتظار التنفيذ</span><strong>${data.summary.planned}</strong></button>
        <button type="button" data-status-filter="postponed"><span>مؤجل</span><strong>${data.summary.postponed}</strong></button>
        <div><span>نسبة التنفيذ</span><strong>${data.summary.completion_percent}%</strong></div>
      </div>
      <div class="card executed-progress-card">
        <div><strong>تقدم تنفيذ الدروس والأنشطة</strong><span>${data.summary.lessons_done} درس منفذ • ${data.summary.activities_done} نشاط منفذ</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${data.summary.completion_percent}%"></div></div>
      </div>
      <div class="filter-bar executed-filters">
        <input class="form-control search-input" id="executed-search" type="search" placeholder="ابحث بالاسم أو الحلقة أو التخطيط" value="${escapeHtml(search)}" />
        <select class="form-control" id="executed-kind">
          <option value="all" ${kind === 'all' ? 'selected' : ''}>الدروس والأنشطة</option>
          <option value="lesson" ${kind === 'lesson' ? 'selected' : ''}>الدروس فقط</option>
          <option value="activity" ${kind === 'activity' ? 'selected' : ''}>الأنشطة فقط</option>
        </select>
        <select class="form-control" id="executed-status">
          <option value="all" ${status === 'all' ? 'selected' : ''}>كل الحالات</option>
          ${Object.entries(SCHEDULE_STATUSES).map(([value, label]) =>
            `<option value="${value}" ${status === value ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </div>
      ${items.length ? `<div class="card table-card"><div class="table-wrap responsive-table-wrap"><table class="responsive-table">
        <thead><tr><th>المخطط</th><th>الموعد</th><th>التنفيذ الفعلي</th><th>المشاركة</th><th>الحالة</th><th>إجراء</th></tr></thead>
        <tbody>${items.map((item) => `
          <tr>
            <td data-label="المخطط"><strong>${escapeHtml(item.title)}</strong>
              <small>${item.kind === 'lesson' ? 'درس' : 'نشاط'} • ${escapeHtml(item.circle_name || 'جميع الحلقات')}${item.planning_title ? ` • ضمن ${escapeHtml(item.planning_title)}` : ''}</small>
              ${item.notes ? `<small>${escapeHtml(item.notes)}</small>` : ''}
            </td>
            <td data-label="الموعد">${formatDateAr(item.date)}<small>${escapeHtml(item.place)}</small></td>
            <td data-label="التنفيذ الفعلي">${item.executed_at ? formatDateAr(item.executed_at) : 'لم يُنفذ بعد'}</td>
            <td data-label="المشاركة">${item.participants_count ?? '—'} / ${item.target_count ?? '—'}${item.participation_percent !== null ? `<small>${item.participation_percent}%</small>` : ''}</td>
            <td data-label="الحالة"><select class="form-control status-select" data-executed-status="${item.id}" aria-label="حالة التنفيذ">
              ${Object.entries(SCHEDULE_STATUSES).map(([value, label]) =>
                `<option value="${value}" ${item.status === value ? 'selected' : ''}>${label}</option>`).join('')}
            </select></td>
            <td data-label="إجراء"><button type="button" class="btn btn-secondary btn-sm" data-executed-edit="${item.id}">تفاصيل التنفيذ</button></td>
          </tr>`).join('')}</tbody>
      </table></div></div>` : `<div class="card empty-state"><h4>لا توجد عناصر مطابقة</h4><p>غيّر عوامل التصفية أو أنشئ تخطيطًا جديدًا.</p></div>`}
    `;
    bind();
  }

  function openExecutionEdit(item) {
    openModal({
      title: `تفاصيل تنفيذ: ${item.title}`,
      bodyHtml: `
        <form id="execution-form" class="form-grid">
          <div class="form-group"><label class="form-label">حالة التنفيذ</label>
            <select class="form-control" name="status">${Object.entries(SCHEDULE_STATUSES)
              .map(([value, label]) => `<option value="${value}" ${item.status === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
          <div class="form-group"><label class="form-label">تاريخ التنفيذ الفعلي</label>
            <input class="form-control" type="date" name="executed_date" value="${escapeHtml(String(item.executed_at || item.date).slice(0, 10))}" /></div>
          <div class="form-group"><label class="form-label">العدد المستهدف</label>
            <input class="form-control" type="number" min="0" name="target_count" value="${item.target_count ?? ''}" /></div>
          <div class="form-group"><label class="form-label">عدد المشاركين فعليًا</label>
            <input class="form-control" type="number" min="0" name="participants_count" value="${item.participants_count ?? ''}" /></div>
          <div class="form-group full"><label class="form-label">ملاحظات التنفيذ / أسباب التعثر</label>
            <textarea class="form-control" name="notes" rows="3">${escapeHtml(item.notes || '')}</textarea></div>
          <div class="modal-footer form-group full">
            <button type="button" class="btn btn-secondary" id="execution-cancel">إلغاء</button>
            <button type="submit" class="btn btn-primary">حفظ التنفيذ</button>
          </div>
        </form>`,
      onMount: (root, close) => {
        root.querySelector('#execution-cancel').addEventListener('click', close);
        root.querySelector('#execution-form').addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = Object.fromEntries(new FormData(event.target).entries());
          try {
            await api.put(`/schedule-plans/${item.id}`, {
              ...item,
              status: values.status,
              executed_at: values.status === 'done' ? `${values.executed_date} 00:00:00` : null,
              target_count: values.target_count,
              participants_count: values.participants_count,
              notes: values.notes,
            });
            showToast('تم تحديث المنفذ');
            close();
            renderExecutedView(container, ctx);
          } catch (error) { showToast(error.message, 'error'); }
        });
      },
    });
  }

  function bind() {
    container.querySelector('#go-planning').addEventListener('click', () => ctx.navigate('planning'));
    container.querySelectorAll('[data-status-filter]').forEach((button) =>
      button.addEventListener('click', () => { status = button.dataset.statusFilter; render(); }));
    container.querySelector('#executed-search').addEventListener('input', (event) => {
      search = event.target.value;
      const position = event.target.selectionStart;
      render();
      const input = container.querySelector('#executed-search');
      input.focus();
      input.setSelectionRange(position, position);
    });
    container.querySelector('#executed-kind').addEventListener('change', (event) => { kind = event.target.value; render(); });
    container.querySelector('#executed-status').addEventListener('change', (event) => { status = event.target.value; render(); });
    container.querySelectorAll('[data-executed-status]').forEach((select) =>
      select.addEventListener('change', async () => {
        const item = data.items.find((row) => row.id === Number(select.dataset.executedStatus));
        try {
          await api.put(`/schedule-plans/${item.id}`, { ...item, status: select.value });
          showToast(select.value === 'done' ? 'تم تسجيله في المنفذ' : 'تم تحديث حالة التنفيذ');
          renderExecutedView(container, ctx);
        } catch (error) { showToast(error.message, 'error'); render(); }
      }));
    container.querySelectorAll('[data-executed-edit]').forEach((button) =>
      button.addEventListener('click', () =>
        openExecutionEdit(data.items.find((item) => item.id === Number(button.dataset.executedEdit)))));
  }

  render();
}
