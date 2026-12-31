import { api } from '../api.js';
import { escapeHtml, icons, openModal, showToast, studentFullName } from '../ui.js';

export async function renderCentersView(container, ctx) {
  const { user, navigate } = ctx;
  const isTeacher = user.role === 'teacher';
  const centers = await api.get('/centers');
  let selectedCenterId = ctx.center_id || centers[0]?.id || '';
  let circles = [];
  let students = [];

  async function loadChildren() {
    if (!selectedCenterId) {
      circles = [];
      students = [];
      return;
    }
    [circles, students] = await Promise.all([
      api.get(`/circles?center_id=${selectedCenterId}`),
      api.get(`/students?center_id=${selectedCenterId}`),
    ]);
  }

  function openCenterForm(existing = null) {
    openModal({
      title: existing ? 'تعديل بيانات المركز' : 'إضافة مركز جديد',
      bodyHtml: `
        <form id="center-form" class="form-grid">
          <div class="form-group full"><label class="form-label">اسم المركز</label>
            <input class="form-control" name="name" required value="${escapeHtml(existing?.name || '')}" /></div>
          <div class="form-group"><label class="form-label">الموقع</label>
            <input class="form-control" name="location" value="${escapeHtml(existing?.location || '')}" /></div>
          <div class="form-group"><label class="form-label">رقم التواصل</label>
            <input class="form-control" name="phone" value="${escapeHtml(existing?.phone || '')}" /></div>
          <div class="form-group full"><label class="form-label">وصف المركز</label>
            <textarea class="form-control" name="description" rows="3">${escapeHtml(existing?.description || '')}</textarea></div>
          <label class="form-group full planning-section-toggle">
            <span><strong>المركز الافتراضي</strong><small>يُستخدم عند إضافة حلقة أو طالب دون اختيار مركز</small></span>
            <input type="checkbox" name="is_default" ${existing?.is_default ? 'checked' : ''} />
          </label>
          <div class="modal-footer form-group full">
            <button type="button" class="btn btn-secondary" id="center-cancel">إلغاء</button>
            <button type="submit" class="btn btn-primary">${existing ? 'حفظ التعديلات' : 'إضافة المركز'}</button>
          </div>
        </form>`,
      onMount: (root, close) => {
        root.querySelector('#center-cancel').addEventListener('click', close);
        root.querySelector('#center-form').addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = Object.fromEntries(new FormData(event.target).entries());
          values.is_default = Boolean(values.is_default);
          try {
            const saved = existing
              ? await api.put(`/centers/${existing.id}`, values)
              : await api.post('/centers', values);
            showToast(existing ? 'تم تحديث المركز' : 'تمت إضافة المركز');
            close();
            renderCentersView(container, { ...ctx, center_id: saved.id });
          } catch (error) { showToast(error.message, 'error'); }
        });
      },
    });
  }

  function openCircleForm(existing = null) {
    openModal({
      title: existing ? 'تعديل الحلقة' : 'إضافة حلقة إلى المركز',
      bodyHtml: `
        <form id="center-circle-form" class="form-grid">
          <div class="form-group full"><label class="form-label">المركز</label>
            <select class="form-control" name="center_id" required>
              ${centers.map((center) => `<option value="${center.id}" ${Number(existing?.center_id || selectedCenterId) === center.id ? 'selected' : ''}>${escapeHtml(center.name)}</option>`).join('')}
            </select></div>
          <div class="form-group full"><label class="form-label">اسم الحلقة</label>
            <input class="form-control" name="name" required value="${escapeHtml(existing?.name || '')}" /></div>
          <div class="form-group"><label class="form-label">المستوى</label>
            <select class="form-control" name="level">
              ${['مبتدئ', 'متوسط', 'متقدم', 'مراجعة وإتقان'].map((level) =>
                `<option value="${level}" ${existing?.level === level ? 'selected' : ''}>${level}</option>`).join('')}
            </select></div>
          <div class="form-group"><label class="form-label">المكان / القاعة</label>
            <input class="form-control" name="room" value="${escapeHtml(existing?.room || '')}" /></div>
          <div class="form-group"><label class="form-label">الأيام</label>
            <input class="form-control" name="schedule_days" value="${escapeHtml(existing?.schedule_days || 'الأحد، الثلاثاء، الخميس')}" /></div>
          <div class="form-group"><label class="form-label">الوقت</label>
            <input class="form-control" name="schedule_time" value="${escapeHtml(existing?.schedule_time || 'بعد العصر')}" /></div>
          <div class="form-group full"><label class="form-label">وصف الحلقة</label>
            <textarea class="form-control" name="description" rows="2">${escapeHtml(existing?.description || '')}</textarea></div>
          <div class="modal-footer form-group full">
            <button type="button" class="btn btn-secondary" id="circle-cancel">إلغاء</button>
            <button type="submit" class="btn btn-primary">${existing ? 'حفظ التعديلات' : 'إضافة الحلقة'}</button>
          </div>
        </form>`,
      onMount: (root, close) => {
        root.querySelector('#circle-cancel').addEventListener('click', close);
        root.querySelector('#center-circle-form').addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = Object.fromEntries(new FormData(event.target).entries());
          try {
            if (existing) await api.put(`/circles/${existing.id}`, values);
            else await api.post('/circles', values);
            showToast(existing ? 'تم تحديث الحلقة وربط طلابها بمركزها' : 'تمت إضافة الحلقة إلى المركز');
            close();
            renderCentersView(container, { ...ctx, center_id: Number(values.center_id) });
          } catch (error) { showToast(error.message, 'error'); }
        });
      },
    });
  }

  async function render() {
    await loadChildren();
    const center = centers.find((item) => item.id === Number(selectedCenterId));
    const stats = center?.stats || {};
    container.innerHTML = `
      <div class="section-header page-hero">
        <div>
          <span class="page-eyebrow">المركز ← الحلقة ← الطلاب ← المتابعة اليومية</span>
          <h2 class="section-title">المراكز والحلقات</h2>
          <p class="section-desc">بيانات وإحصائيات كل مركز وحلقاته وطلابه منظمة ومستقلة.</p>
        </div>
        ${isTeacher ? `<div class="card-actions">
          <button type="button" class="btn btn-secondary" id="add-center">${icons.plus} مركز جديد</button>
          <button type="button" class="btn btn-primary" id="add-circle" ${centers.length ? '' : 'disabled'}>${icons.plus} حلقة جديدة</button>
        </div>` : ''}
      </div>

      ${centers.length ? `
        <div class="filter-bar hierarchy-filter">
          <label>المركز
            <select class="form-control" id="center-select">
              ${centers.map((item) => `<option value="${item.id}" ${item.id === Number(selectedCenterId) ? 'selected' : ''}>${escapeHtml(item.name)}${item.is_default ? ' (الافتراضي)' : ''}</option>`).join('')}
            </select>
          </label>
          ${isTeacher && center ? `<button type="button" class="btn btn-ghost" id="edit-center">${icons.edit} تعديل المركز</button>` : ''}
        </div>
        <section class="card hierarchy-center-card">
          <div class="card-header">
            <div>
              <h3 class="card-title">${escapeHtml(center?.name || '')}</h3>
              <p class="card-subtitle">${escapeHtml(center?.location || 'الموقع غير محدد')}${center?.phone ? ` • ${escapeHtml(center.phone)}` : ''}</p>
              ${center?.description ? `<p class="planning-notes">${escapeHtml(center.description)}</p>` : ''}
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-center-daily>المتابعة اليومية</button>
          </div>
          <div class="planning-overview-stats hierarchy-stats">
            <div><span>الحلقات</span><strong>${stats.circle_count || 0}</strong></div>
            <div><span>الطلاب</span><strong>${stats.student_count || 0}</strong></div>
            <div><span>نسبة الحضور</span><strong>${stats.attendance_rate || 0}%</strong></div>
            <div><span>الحفظ / المراجعة</span><strong>${stats.hifz_count || 0} / ${stats.revision_count || 0}</strong></div>
            <div><span>خطط نشطة</span><strong>${stats.active_plans || 0}</strong></div>
            <div><span>دروس / أنشطة</span><strong>${stats.lesson_plans || 0} / ${stats.activity_plans || 0}</strong></div>
            <div><span>المنفذ</span><strong>${stats.executed_count || 0}</strong></div>
            <div><span>سجلات المتابعة</span><strong>${stats.followup_count || 0}</strong></div>
          </div>
        </section>

        <div class="section-header hierarchy-subheader">
          <div><h3 class="section-title">حلقات ${escapeHtml(center?.name || '')}</h3>
          <p class="section-desc">افتح طلاب الحلقة أو متابعتها اليومية أو تخطيطها مباشرة.</p></div>
        </div>
        ${circles.length ? `<div class="grid-3 hierarchy-circles">
          ${circles.map((circle) => `
            <article class="card hierarchy-circle-card">
              <div class="badge-row"><span class="badge badge-emerald">${escapeHtml(circle.level)}</span>
                <span class="badge badge-gold">${circle.student_count || 0} طالب</span></div>
              <h3>${escapeHtml(circle.name)}</h3>
              <p>${escapeHtml(circle.description || 'حلقة لتحفيظ كتاب الله ومراجعته بإتقان.')}</p>
              <div class="planning-meta">
                <span><strong>الأيام</strong>${escapeHtml(circle.schedule_days || '—')}</span>
                <span><strong>الوقت</strong>${escapeHtml(circle.schedule_time || '—')}</span>
                <span><strong>الحضور</strong>${circle.attendance_rate || 0}%</span>
                <span><strong>الحفظ / المراجعة</strong>${circle.hifz_count || 0} / ${circle.revision_count || 0}</span>
              </div>
              <div class="hierarchy-actions">
                <button type="button" class="btn btn-primary btn-sm" data-circle-daily="${circle.id}">المتابعة اليومية</button>
                <button type="button" class="btn btn-secondary btn-sm" data-circle-students="${circle.id}">الطلاب</button>
                <button type="button" class="btn btn-ghost btn-sm" data-circle-planning="${circle.id}">التخطيط</button>
                ${isTeacher ? `<button type="button" class="icon-btn" data-edit-circle="${circle.id}" title="تعديل">${icons.edit}</button>` : ''}
              </div>
              ${students.filter((student) => student.circle_id === circle.id).length ? `
                <div class="hierarchy-student-names">
                  ${students.filter((student) => student.circle_id === circle.id)
                    .map((student) => studentFullName(student.full_name)).join('')}
                </div>` : '<p class="planning-notes">لا يوجد طلاب في هذه الحلقة بعد.</p>'}
            </article>`).join('')}
        </div>` : `<div class="card empty-state"><h4>لا توجد حلقات في هذا المركز</h4><p>أضف أول حلقة تابعة له.</p></div>`}
      ` : `<div class="card empty-state"><h4>لا توجد مراكز بعد</h4><p>${isTeacher ? 'أضف أول مركز ثم حلقاته وطلابه.' : 'ستظهر المراكز المرتبطة بأبنائك هنا.'}</p></div>`}
    `;
    bind(center);
  }

  function bind(center) {
    container.querySelector('#add-center')?.addEventListener('click', () => openCenterForm());
    container.querySelector('#edit-center')?.addEventListener('click', () => openCenterForm(center));
    container.querySelector('#add-circle')?.addEventListener('click', () => openCircleForm());
    container.querySelector('#center-select')?.addEventListener('change', (event) => {
      selectedCenterId = Number(event.target.value);
      render();
    });
    container.querySelector('[data-center-daily]')?.addEventListener('click', () =>
      navigate('daily', { center_id: Number(selectedCenterId) }));
    container.querySelectorAll('[data-circle-daily]').forEach((button) =>
      button.addEventListener('click', () => navigate('daily', {
        center_id: Number(selectedCenterId), circle_id: Number(button.dataset.circleDaily),
      })));
    container.querySelectorAll('[data-circle-students]').forEach((button) =>
      button.addEventListener('click', () => navigate('students', {
        center_id: Number(selectedCenterId), circle_id: Number(button.dataset.circleStudents),
      })));
    container.querySelectorAll('[data-circle-planning]').forEach((button) =>
      button.addEventListener('click', () => navigate('planning', {
        center_id: Number(selectedCenterId), circle_id: Number(button.dataset.circlePlanning),
      })));
    container.querySelectorAll('[data-edit-circle]').forEach((button) =>
      button.addEventListener('click', () =>
        openCircleForm(circles.find((circle) => circle.id === Number(button.dataset.editCircle)))));
  }

  await render();
}
