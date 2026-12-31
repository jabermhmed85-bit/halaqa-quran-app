import { api } from '../api.js';
import { escapeHtml, todayIso, formatDateAr, ATT_LABELS, icons, showToast, studentFullName } from '../ui.js';

export async function renderAttendanceView(container, ctx) {
  const { user } = ctx;
  const isTeacher = user.role === 'teacher';
  const circles = await api.get('/circles');

  let activeTab = isTeacher ? 'sheet' : 'history';
  let selectedDate = todayIso();
  let selectedCircle = '';
  let draftState = new Map();

  async function renderSheet() {
    const params = new URLSearchParams({ date: selectedDate });
    if (selectedCircle) params.set('circle_id', selectedCircle);
    const rows = await api.get(`/attendance?${params.toString()}`);

    draftState = new Map();
    rows.forEach((r) => {
      draftState.set(r.student_id, {
        student_id: r.student_id,
        circle_id: r.circle_id,
        status: r.status || 'present',
        note: r.note || '',
      });
    });

    const holder = container.querySelector('#att-body');
    if (!holder) return;

    if (!rows.length) {
      holder.innerHTML = `<div class="card empty-state">لا يوجد طلاب في هذه الحلقة.</div>`;
      return;
    }

    const summary = () => {
      const counts = { present: 0, late: 0, excused: 0, absent: 0 };
      draftState.forEach((v) => {
        counts[v.status] = (counts[v.status] || 0) + 1;
      });
      return counts;
    };

    const drawCounts = () => {
      const c = summary();
      const sEl = container.querySelector('#att-summary-chips');
      if (sEl) {
        sEl.innerHTML = `
          <span class="badge badge-success">حاضر: ${c.present}</span>
          <span class="badge badge-warning">متأخر: ${c.late}</span>
          <span class="badge badge-info">بعذر: ${c.excused}</span>
          <span class="badge badge-danger">غائب: ${c.absent}</span>
        `;
      }
    };

    holder.innerHTML = `
      <div class="card">
        <div class="card-header" style="flex-wrap:wrap;">
          <div>
            <h3 class="card-title">كشف حضور يوم ${escapeHtml(formatDateAr(selectedDate))}</h3>
            <div id="att-summary-chips" style="display:flex; gap:6px; margin-top:8px; flex-wrap:wrap;"></div>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-sm" id="mark-all-present">تحديد الكل حاضر</button>
            <button type="button" class="btn btn-primary btn-sm" id="save-attendance-btn">${icons.check} حفظ كشف الحضور</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>الطالب</th>
                <th>الحلقة</th>
                <th>الحالة</th>
                <th>ملاحظة</th>
              </tr>
            </thead>
            <tbody>
              ${rows
                .map((r) => {
                  const st = draftState.get(r.student_id).status;
                  return `
                  <tr data-sid="${r.student_id}">
                    <td><strong>${studentFullName(r.full_name)}</strong></td>
                    <td style="color:var(--ink-muted); font-size:0.86rem;">${escapeHtml(r.circle_name || '—')}</td>
                    <td>
                      <div class="att-toggle-group">
                        ${['present', 'late', 'excused', 'absent']
                          .map(
                            (statusKey) => `
                          <button type="button" class="att-btn ${st === statusKey ? `active-${statusKey}` : ''}"
                                  data-set-status="${statusKey}" data-sid="${r.student_id}">
                            ${ATT_LABELS[statusKey].label}
                          </button>
                        `
                          )
                          .join('')}
                      </div>
                    </td>
                    <td>
                      <input type="text" class="form-control" style="padding:6px 10px; font-size:0.84rem; min-width:160px;"
                             data-note-sid="${r.student_id}" value="${escapeHtml(r.note || '')}" placeholder="ملاحظة اختيارية..." />
                    </td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    drawCounts();

    holder.querySelectorAll('[data-set-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sid = Number(btn.dataset.sid);
        const status = btn.dataset.setStatus;
        const entry = draftState.get(sid);
        if (entry) entry.status = status;
        const group = btn.closest('.att-toggle-group');
        group.querySelectorAll('.att-btn').forEach((b) => {
          b.className = 'att-btn';
        });
        btn.classList.add(`active-${status}`);
        drawCounts();
      });
    });

    holder.querySelectorAll('[data-note-sid]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const entry = draftState.get(Number(inp.dataset.noteSid));
        if (entry) entry.note = inp.value;
      });
    });

    holder.querySelector('#mark-all-present')?.addEventListener('click', () => {
      draftState.forEach((v) => {
        v.status = 'present';
      });
      holder.querySelectorAll('.att-toggle-group').forEach((grp) => {
        grp.querySelectorAll('.att-btn').forEach((b) => {
          b.className = b.dataset.setStatus === 'present' ? 'att-btn active-present' : 'att-btn';
        });
      });
      drawCounts();
    });

    holder.querySelector('#save-attendance-btn')?.addEventListener('click', async () => {
      try {
        const records = Array.from(draftState.values());
        await api.post('/attendance/bulk', { date: selectedDate, records });
        showToast('تم حفظ كشف الحضور بنجاح وإشعار أولياء الأمور عند الغياب أو التأخر');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  async function renderHistory() {
    const params = new URLSearchParams();
    if (selectedCircle) params.set('circle_id', selectedCircle);
    const history = await api.get(`/attendance/history?${params.toString()}`);
    const holder = container.querySelector('#att-body');
    if (!holder) return;

    if (!history.length) {
      holder.innerHTML = `<div class="card empty-state">لا توجد سجلات حضور سابقة.</div>`;
      return;
    }

    holder.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">سجل الحضور والغياب السابق</h3>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>التاريخ</th>
                <th>الطالب</th>
                <th>الحلقة</th>
                <th>الحالة</th>
                <th>ملاحظة</th>
              </tr>
            </thead>
            <tbody>
              ${history
                .map((h) => {
                  const st = ATT_LABELS[h.status] || { label: h.status, badge: 'badge-neutral' };
                  return `
                  <tr>
                    <td>${escapeHtml(formatDateAr(h.date))}</td>
                    <td><strong>${studentFullName(h.student_name)}</strong></td>
                    <td>${escapeHtml(h.circle_name || '—')}</td>
                    <td><span class="badge ${st.badge}">${st.label}</span></td>
                    <td style="color:var(--ink-muted); font-size:0.85rem;">${escapeHtml(h.note || '—')}</td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function drawShell() {
    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">الحضور والغياب والتأخير</h2>
          <p class="section-desc">رصد سريع للحضور اليومي مع إشعار فوري لولي الأمر في حالات الغياب والتأخر</p>
        </div>
      </div>

      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; margin-bottom:14px;">
        ${
          isTeacher
            ? `<div class="view-tabs" style="margin-bottom:0;">
                <button type="button" class="view-tab ${activeTab === 'sheet' ? 'active' : ''}" data-att-tab="sheet">الرصد اليومي</button>
                <button type="button" class="view-tab ${activeTab === 'history' ? 'active' : ''}" data-att-tab="history">السجل السابق</button>
              </div>`
            : `<div></div>`
        }
        <div class="filter-bar" style="margin-bottom:0; padding:8px 10px;">
          ${
            activeTab === 'sheet'
              ? `<input type="date" class="form-control" id="att-date" value="${selectedDate}" />`
              : ''
          }
          <select class="form-control" id="att-circle">
            <option value="">كل الحلقات</option>
            ${circles.map((c) => `<option value="${c.id}" ${selectedCircle === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div id="att-body"><div class="empty-state">جاري التحميل...</div></div>
    `;

    container.querySelectorAll('[data-att-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.attTab;
        drawShell();
      });
    });

    container.querySelector('#att-date')?.addEventListener('change', (e) => {
      selectedDate = e.target.value || todayIso();
      renderSheet();
    });
    container.querySelector('#att-circle')?.addEventListener('change', (e) => {
      selectedCircle = e.target.value;
      activeTab === 'sheet' ? renderSheet() : renderHistory();
    });

    if (activeTab === 'sheet' && isTeacher) {
      renderSheet();
    } else {
      renderHistory();
    }
  }

  drawShell();
}
