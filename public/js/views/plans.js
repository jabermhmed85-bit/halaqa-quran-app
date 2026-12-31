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
  studentFullName,
} from '../ui.js';
import { SURAHS } from '../surahs-data.js';

export async function renderPlansView(container, ctx) {
  const { user } = ctx;
  const isTeacher = user.role === 'teacher';
  const [plans, students] = await Promise.all([api.get('/plans'), api.get('/students')]);

  function openPlanModal() {
    openModal({
      title: 'إضافة خطة حفظ أو مراجعة جديدة',
      bodyHtml: `
        <form id="plan-form">
          <div class="form-grid">
            <div class="form-group full">
              <label class="form-label">الطالب</label>
              <select class="form-control" name="student_id" required>
                ${students.map((s) => `<option value="${s.id}">${escapeHtml(s.full_name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group full">
              <label class="form-label">عنوان الخطة</label>
              <input class="form-control" name="title" required placeholder="مثال: إتمام جزء عمّ خلال شهر" />
            </div>
            <div class="form-group">
              <label class="form-label">نوع الخطة</label>
              <select class="form-control" name="type">
                <option value="hifz">حفظ</option>
                <option value="revision">مراجعة وتثبيت</option>
                <option value="tilawah">تلاوة</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">الهدف اليومي</label>
              <input class="form-control" name="daily_target" required placeholder="وجه واحد يوميًا" />
            </div>
            <div class="form-group">
              <label class="form-label">من سورة</label>
              <select class="form-control" name="surah_from">
                ${SURAHS.map((s) => `<option value="${s.name}">${s.id}. ${s.name}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">إلى سورة</label>
              <select class="form-control" name="surah_to">
                ${SURAHS.map((s, idx) => `<option value="${s.name}" ${idx === 1 ? 'selected' : ''}>${s.id}. ${s.name}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">تاريخ البدء</label>
              <input class="form-control" type="date" name="start_date" value="${todayIso()}" />
            </div>
            <div class="form-group">
              <label class="form-label">تاريخ الإنجاز المتوقع</label>
              <input class="form-control" type="date" name="end_date" value="${new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)}" />
            </div>
            <div class="form-group full">
              <label class="form-label">ملاحظات وإرشادات</label>
              <textarea class="form-control" name="notes" placeholder="توجيهات للحفظ اليومي والمراجعة..."></textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="pl-cancel">إلغاء</button>
            <button type="submit" class="btn btn-primary">حفظ الخطة</button>
          </div>
        </form>
      `,
      onMount: (root, close) => {
        root.querySelector('#pl-cancel')?.addEventListener('click', close);
        root.querySelector('#plan-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const payload = Object.fromEntries(new FormData(e.target).entries());
          try {
            await api.post('/plans', payload);
            showToast('تم إنشاء الخطة وإشعار الطالب وولي الأمر');
            close();
            renderPlansView(container, ctx);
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
        <h2 class="section-title">خطط الحفظ والمهام اليومية</h2>
        <p class="section-desc">خطط مخصصة لكل طالب مع تتبّع نسبة الإنجاز والأهداف اليومية</p>
      </div>
      ${isTeacher ? `<button type="button" class="btn btn-primary" id="add-plan-btn">${icons.plus} خطة جديدة</button>` : ''}
    </div>

    ${
      plans.length
        ? `<div class="grid-2">
          ${plans
            .map((p) => {
              const t = PLAN_TYPE_LABELS[p.type] || { label: p.type, badge: 'badge-neutral' };
              const st = PLAN_STATUS_LABELS[p.status] || { label: p.status, badge: 'badge-neutral' };
              return `
              <div class="card" style="display:flex; flex-direction:column; gap:12px;">
                <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:8px;">
                  <div>
                    <div style="display:flex; gap:6px; margin-bottom:8px;">
                      <span class="badge ${t.badge}">${t.label}</span>
                      <span class="badge ${st.badge}">${st.label}</span>
                    </div>
                    <h3 style="font-size:1.08rem; color:var(--emerald-900);">${escapeHtml(p.title)}</h3>
                    <div style="font-size:0.84rem; color:var(--ink-muted); margin-top:2px;">
                      الطالب: <strong style="color:var(--ink-secondary)">${studentFullName(p.student_name)}</strong>
                    </div>
                  </div>
                  ${
                    isTeacher
                      ? `<button type="button" class="icon-btn" style="color:var(--status-danger)" data-del-plan="${p.id}" title="حذف">${icons.trash}</button>`
                      : ''
                  }
                </div>

                <div style="background:var(--bg-surface-soft); padding:10px 12px; border-radius:var(--radius-sm); font-size:0.84rem; display:grid; grid-template-columns:1fr 1fr; gap:6px;">
                  <div><strong>النطاق:</strong> ${escapeHtml(p.surah_from)} ← ${escapeHtml(p.surah_to)}</div>
                  <div><strong>الهدف اليومي:</strong> ${escapeHtml(p.daily_target)}</div>
                  <div><strong>من:</strong> ${formatDateAr(p.start_date)}</div>
                  <div><strong>إلى:</strong> ${formatDateAr(p.end_date)}</div>
                </div>

                ${p.notes ? `<p style="font-size:0.84rem; color:var(--ink-secondary);">${escapeHtml(p.notes)}</p>` : ''}

                <div>
                  <div style="display:flex; justify-content:space-between; font-size:0.84rem; margin-bottom:6px;">
                    <span>نسبة الإنجاز</span>
                    <strong class="tabular" id="pct-label-${p.id}" style="color:var(--emerald-800);">${p.progress_percent}%</strong>
                  </div>
                  <div class="progress-track" style="height:10px; margin-bottom:8px;">
                    <div class="progress-fill" id="pct-bar-${p.id}" style="width:${p.progress_percent}%"></div>
                  </div>
                  <div style="display:flex; align-items:center; gap:10px;">
                    <input type="range" min="0" max="100" step="5" value="${p.progress_percent}"
                           data-plan-range="${p.id}" style="flex:1; accent-color:var(--emerald-700);" />
                    <button type="button" class="btn btn-secondary btn-sm" data-save-plan="${p.id}">تحديث</button>
                  </div>
                </div>
              </div>
            `;
            })
            .join('')}
        </div>`
        : `<div class="card empty-state"><h4>لا توجد خطط حفظ بعد</h4><p>أنشئ خطة مخصصة لمتابعة تقدم الطلاب.</p></div>`
    }
  `;

  container.querySelector('#add-plan-btn')?.addEventListener('click', openPlanModal);

  container.querySelectorAll('[data-plan-range]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const id = inp.dataset.planRange;
      const lbl = container.querySelector(`#pct-label-${id}`);
      const bar = container.querySelector(`#pct-bar-${id}`);
      if (lbl) lbl.textContent = `${inp.value}%`;
      if (bar) bar.style.width = `${inp.value}%`;
    });
  });

  container.querySelectorAll('[data-save-plan]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.savePlan;
      const range = container.querySelector(`[data-plan-range="${id}"]`);
      try {
        await api.put(`/plans/${id}`, { progress_percent: Number(range.value) });
        showToast('تم تحديث نسبة إنجاز الخطة');
        renderPlansView(container, ctx);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('[data-del-plan]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('هل تريد حذف هذه الخطة؟')) return;
      try {
        await api.del(`/plans/${btn.dataset.delPlan}`);
        showToast('تم حذف الخطة');
        renderPlansView(container, ctx);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}
