import { api } from '../api.js';
import { escapeHtml, icons, openModal, showToast } from '../ui.js';

export async function renderCirclesView(container, ctx) {
  const { user, navigate } = ctx;
  const isTeacher = user.role === 'teacher';
  const centers = await api.get('/centers');
  let selectedCenter = ctx.center_id ? String(ctx.center_id) : '';
  const circles = await api.get(selectedCenter ? `/circles?center_id=${selectedCenter}` : '/circles');

  function openCircleForm(existing = null) {
    openModal({
      title: existing ? 'تعديل بيانات الحلقة' : 'إنشاء حلقة قرآنية جديدة',
      bodyHtml: `
        <form id="circle-form">
          <div class="form-grid">
            <div class="form-group full">
              <label class="form-label">المركز</label>
              <select class="form-control" name="center_id" required>
                ${centers.map((center) => `<option value="${center.id}" ${Number(existing?.center_id || selectedCenter || centers[0]?.id) === center.id ? 'selected' : ''}>${escapeHtml(center.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group full">
              <label class="form-label">اسم الحلقة</label>
              <input class="form-control" name="name" required value="${escapeHtml(existing?.name || '')}" placeholder="مثال: حلقة الفجر المباركة" />
            </div>
            <div class="form-group">
              <label class="form-label">المستوى</label>
              <select class="form-control" name="level">
                ${['مبتدئ', 'متوسط', 'متقدم', 'مراجعة وإتقان']
                  .map((lvl) => `<option value="${lvl}" ${existing?.level === lvl ? 'selected' : ''}>${lvl}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">المكان / القاعة</label>
              <input class="form-control" name="room" value="${escapeHtml(existing?.room || '')}" placeholder="قاعة 1" />
            </div>
            <div class="form-group">
              <label class="form-label">الأيام</label>
              <input class="form-control" name="schedule_days" value="${escapeHtml(existing?.schedule_days || 'الأحد، الثلاثاء، الخميس')}" />
            </div>
            <div class="form-group">
              <label class="form-label">الوقت</label>
              <input class="form-control" name="schedule_time" value="${escapeHtml(existing?.schedule_time || 'بعد العصر (4:00 - 5:30 م)')}" />
            </div>
            <div class="form-group full">
              <label class="form-label">وصف الحلقة وأهدافها</label>
              <textarea class="form-control" name="description" placeholder="نبذة عن منهج الحلقة...">${escapeHtml(existing?.description || '')}</textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="c-cancel">إلغاء</button>
            <button type="submit" class="btn btn-primary">${existing ? 'حفظ التعديلات' : 'إضافة الحلقة'}</button>
          </div>
        </form>
      `,
      onMount: (root, close) => {
        root.querySelector('#c-cancel')?.addEventListener('click', close);
        root.querySelector('#circle-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const payload = Object.fromEntries(fd.entries());
          try {
            if (existing) {
              await api.put(`/circles/${existing.id}`, payload);
              showToast('تم تحديث بيانات الحلقة');
            } else {
              await api.post('/circles', payload);
              showToast('تم إنشاء الحلقة بنجاح');
            }
            close();
            renderCirclesView(container, ctx);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      },
    });
  }

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-title">الحلقات القرآنية والمستويات</h2>
        <p class="section-desc">تنظيم الحلقات، المواعيد، القاعات، ومتابعة متوسط أداء كل حلقة</p>
      </div>
      ${isTeacher ? `<button type="button" class="btn btn-primary" id="add-circle-btn">${icons.plus} حلقة جديدة</button>` : ''}
    </div>
    <div class="filter-bar hierarchy-filter">
      <label>المركز
        <select class="form-control" id="circle-center-filter">
          <option value="">كل المراكز</option>
          ${centers.map((center) => `<option value="${center.id}" ${selectedCenter === String(center.id) ? 'selected' : ''}>${escapeHtml(center.name)}</option>`).join('')}
        </select>
      </label>
      <button type="button" class="btn btn-ghost" id="go-centers">إدارة المراكز</button>
    </div>

    ${
      circles.length
        ? `<div class="grid-3">
          ${circles
            .map(
              (c) => `
            <div class="card" style="display:flex; flex-direction:column; gap:12px;">
              <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:8px;">
                <div>
                  <span class="badge badge-emerald">${escapeHtml(c.level)}</span>
                  <span class="badge badge-gold">${escapeHtml(c.center_name || 'بدون مركز')}</span>
                  <h3 style="font-size:1.12rem; color:var(--emerald-900); margin-top:8px;">${escapeHtml(c.name)}</h3>
                </div>
                ${
                  isTeacher
                    ? `<div style="display:flex; gap:4px;">
                        <button type="button" class="icon-btn" data-edit-circle="${c.id}" title="تعديل">${icons.edit}</button>
                        <button type="button" class="icon-btn" style="color:var(--status-danger)" data-del-circle="${c.id}" title="حذف">${icons.trash}</button>
                      </div>`
                    : ''
                }
              </div>
              <p style="font-size:0.86rem; color:var(--ink-secondary); flex:1;">
                ${escapeHtml(c.description || 'حلقة لتحفيظ كتاب الله ومراجعته بإتقان.')}
              </p>
              <div style="background:var(--bg-surface-soft); border-radius:var(--radius-sm); padding:10px 12px; font-size:0.82rem; display:flex; flex-direction:column; gap:4px;">
                <div><strong>الأيام:</strong> ${escapeHtml(c.schedule_days)}</div>
                <div><strong>الوقت:</strong> ${escapeHtml(c.schedule_time)}</div>
                <div><strong>المكان:</strong> ${escapeHtml(c.room)}</div>
              </div>
              <div style="display:flex; justify-content:space-between; align-items:center; padding-top:8px; border-top:1px solid var(--border-subtle); font-size:0.84rem;">
                <span><strong>${c.student_count || 0}</strong> طالب</span>
                <span class="badge badge-gold">متوسط التقييم: ${c.avg_score || 0}%</span>
              </div>
              <div class="hierarchy-actions">
                <button type="button" class="btn btn-primary btn-sm" data-circle-daily="${c.id}">المتابعة اليومية</button>
                <button type="button" class="btn btn-secondary btn-sm" data-circle-students="${c.id}">الطلاب</button>
                <button type="button" class="btn btn-ghost btn-sm" data-circle-planning="${c.id}">التخطيط</button>
              </div>
            </div>
          `
            )
            .join('')}
        </div>`
        : `<div class="card empty-state"><h4>لا توجد حلقات بعد</h4><p>ابدأ بإضافة أول حلقة قرآنية.</p></div>`
    }
  `;

  container.querySelector('#add-circle-btn')?.addEventListener('click', () => openCircleForm());
  container.querySelector('#go-centers')?.addEventListener('click', () => navigate('centers'));
  container.querySelector('#circle-center-filter')?.addEventListener('change', (event) => {
    renderCirclesView(container, { ...ctx, center_id: event.target.value || undefined });
  });
  container.querySelectorAll('[data-circle-daily]').forEach((button) =>
    button.addEventListener('click', () => {
      const circle = circles.find((item) => item.id === Number(button.dataset.circleDaily));
      navigate('daily', { center_id: circle?.center_id, circle_id: circle?.id });
    }));
  container.querySelectorAll('[data-circle-students]').forEach((button) =>
    button.addEventListener('click', () => {
      const circle = circles.find((item) => item.id === Number(button.dataset.circleStudents));
      navigate('students', { center_id: circle?.center_id, circle_id: circle?.id });
    }));
  container.querySelectorAll('[data-circle-planning]').forEach((button) =>
    button.addEventListener('click', () => {
      const circle = circles.find((item) => item.id === Number(button.dataset.circlePlanning));
      navigate('planning', { center_id: circle?.center_id, circle_id: circle?.id });
    }));
  container.querySelectorAll('[data-edit-circle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const c = circles.find((x) => x.id === Number(btn.dataset.editCircle));
      if (c) openCircleForm(c);
    });
  });
  container.querySelectorAll('[data-del-circle]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('هل أنت متأكد من حذف هذه الحلقة؟')) return;
      try {
        await api.del(`/circles/${btn.dataset.delCircle}`);
        showToast('تم حذف الحلقة');
        renderCirclesView(container, ctx);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}
