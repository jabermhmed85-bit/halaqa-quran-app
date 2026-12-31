import { api } from '../api.js';
import { escapeHtml, formatDateAr, icons, openModal, showToast, studentFullName } from '../ui.js';

const EXAM_PARTS = [
  ['hifz', 'درجة الحفظ'],
  ['tilawah', 'درجة التلاوة'],
  ['ahkam', 'درجة أحكام التجويد'],
  ['discipline', 'درجة الانضباط'],
];

export async function renderExamsView(container, ctx) {
  const { user } = ctx;
  const isTeacher = user.role === 'teacher';
  const [exams, circles, students] = await Promise.all([
    api.get('/exams'),
    api.get('/circles'),
    api.get('/students'),
  ]);

  function openNewExamModal() {
    openModal({
      title: 'جدولة اختبار قرآني جديد',
      bodyHtml: `
        <form id="exam-form">
          <div class="form-grid">
            <div class="form-group full">
              <label class="form-label">عنوان الاختبار</label>
              <input class="form-control" name="title" required placeholder="مثال: اختبار جزء عمّ الفصلي" />
            </div>
            <div class="form-group full">
              <label class="form-label">نطاق الاختبار (السور أو الأجزاء)</label>
              <input class="form-control" name="scope" required placeholder="من سورة النبأ إلى سورة الناس" />
            </div>
            <div class="form-group">
              <label class="form-label">الحلقة المستهدفة</label>
              <select class="form-control" name="circle_id">
                <option value="">جميع الحلقات</option>
                ${circles.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">تاريخ الاختبار</label>
              <input class="form-control" type="date" name="exam_date" required value="${new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)}" />
            </div>
            <div class="form-group">
              <label class="form-label">الوقت</label>
              <input class="form-control" name="exam_time" value="4:30 م" />
            </div>
            <div class="form-group full">
              <label class="form-label">تعليمات الاختبار</label>
              <textarea class="form-control" name="notes" placeholder="تفاصيل التقييم والأسئلة..."></textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="ex-cancel">إلغاء</button>
            <button type="submit" class="btn btn-primary">اعتماد الموعد وإرسال تنبيه</button>
          </div>
        </form>
      `,
      onMount: (root, close) => {
        root.querySelector('#ex-cancel')?.addEventListener('click', close);
        root.querySelector('#exam-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const payload = Object.fromEntries(new FormData(e.target).entries());
          try {
            await api.post('/exams', payload);
            showToast('تم جدولة الاختبار وإرسال الإشعارات للطلاب وأولياء الأمور');
            close();
            renderExamsView(container, ctx);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      },
    });
  }

  function openResultModal(exam) {
    const circleStudents = exam.circle_id
      ? students.filter((s) => s.circle_id === exam.circle_id)
      : students;
    openModal({
      title: `رصد درجة — ${exam.title}`,
      bodyHtml: `
        <form id="result-form">
          <div class="form-group">
            <label class="form-label">الطالب</label>
            <select class="form-control" name="student_id" required>
              ${(circleStudents.length ? circleStudents : students)
                .map((s) => `<option value="${s.id}">${escapeHtml(s.full_name)}</option>`)
                .join('')}
            </select>
          </div>
          <div class="form-grid">
            ${EXAM_PARTS.map(
              ([key, label]) => `
              <div class="form-group">
                <label class="form-label">${label} (من 100)</label>
                <input class="form-control" type="number" name="${key}" min="0" max="100" step="0.5" required />
              </div>`
            ).join('')}
          </div>
          <div class="form-group">
            <label class="form-label">المجموع الكلي (من 400)</label>
            <input class="form-control" id="rs-total" readonly value="—" />
          </div>
          <div class="form-group">
            <label class="form-label">ملاحظة وتقييم اللجنة</label>
            <textarea class="form-control" name="feedback" placeholder="مثال: ضبط ممتاز ومراعاة للأحكام..."></textarea>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="rs-cancel">إلغاء</button>
            <button type="submit" class="btn btn-primary">حفظ النتيجة وإشعار الطالب</button>
          </div>
        </form>
      `,
      onMount: (root, close) => {
        root.querySelector('#rs-cancel')?.addEventListener('click', close);
        const form = root.querySelector('#result-form');
        const showTotal = () => {
          const marks = EXAM_PARTS.map(([key]) => form.elements[key].value);
          root.querySelector('#rs-total').value = marks.every((m) => m !== '')
            ? marks.reduce((sum, m) => sum + Number(m), 0)
            : '—';
        };
        // اختيار طالب سبق رصد درجاته يعرضها للتعديل.
        const fill = () => {
          const saved = exam.results.find((r) => r.student_id === Number(form.elements.student_id.value));
          EXAM_PARTS.forEach(([key]) => { form.elements[key].value = saved?.[key] ?? ''; });
          form.elements.feedback.value = saved?.feedback || '';
          showTotal();
        };
        form.elements.student_id.addEventListener('change', fill);
        form.addEventListener('input', showTotal);
        fill();
        root.querySelector('#result-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const payload = Object.fromEntries(new FormData(e.target).entries());
          try {
            await api.post(`/exams/${exam.id}/results`, payload);
            showToast('تم رصد نتيجة الاختبار وإرسال الإشعار');
            close();
            renderExamsView(container, ctx);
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
        <h2 class="section-title">جدول الاختبارات والنتائج</h2>
        <p class="section-desc">تنظيم الاختبارات المرحلية والفصلية وإصدار التقييمات للطلاب وأولياء الأمور</p>
      </div>
      ${isTeacher ? `<button type="button" class="btn btn-primary" id="add-exam-btn">${icons.plus} اختبار جديد</button>` : ''}
    </div>

    ${
      exams.length
        ? `<div style="display:flex; flex-direction:column; gap:16px;">
          ${exams
            .map(
              (ex) => `
            <div class="card">
              <div style="display:flex; flex-wrap:wrap; align-items:flex-start; justify-content:space-between; gap:12px;">
                <div>
                  <div style="display:flex; gap:6px; margin-bottom:8px; flex-wrap:wrap;">
                    <span class="badge ${ex.status === 'scheduled' ? 'badge-gold' : 'badge-success'}">
                      ${ex.status === 'scheduled' ? 'مجدول' : 'مكتمل'}
                    </span>
                    <span class="badge badge-emerald">${escapeHtml(ex.circle_name || 'جميع الحلقات')}</span>
                  </div>
                  <h3 style="font-size:1.12rem; color:var(--emerald-900);">${escapeHtml(ex.title)}</h3>
                  <div style="font-size:0.88rem; color:var(--ink-secondary); margin-top:4px;">
                    <strong>النطاق:</strong> ${escapeHtml(ex.scope)} •
                    <strong>الموعد:</strong> ${formatDateAr(ex.exam_date)} (${escapeHtml(ex.exam_time)}) •
                    <strong>الدرجة:</strong> ${ex.results.length && ex.results.every((r) => r.hifz === null) ? ex.max_score : 400}
                  </div>
                  ${ex.notes ? `<p style="font-size:0.84rem; color:var(--ink-muted); margin-top:6px;">${escapeHtml(ex.notes)}</p>` : ''}
                </div>
                ${
                  isTeacher
                    ? `<div style="display:flex; gap:6px;">
                        <button type="button" class="btn btn-secondary btn-sm" data-record-result="${ex.id}">${icons.clipboard} رصد درجة</button>
                        <button type="button" class="icon-btn" style="color:var(--status-danger)" data-del-exam="${ex.id}">${icons.trash}</button>
                      </div>`
                    : ''
                }
              </div>

              ${
                ex.results && ex.results.length
                  ? `<div style="margin-top:16px; border-top:1px solid var(--border-subtle); padding-top:12px;">
                      <div style="font-size:0.84rem; font-weight:700; color:var(--emerald-900); margin-bottom:8px;">النتائج المرصودة</div>
                      <div class="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>الطالب</th>
                              ${EXAM_PARTS.map(([, label]) => `<th>${label}</th>`).join('')}
                              <th>المجموع</th>
                              <th>التقدير</th>
                              <th>ملاحظة اللجنة</th>
                            </tr>
                          </thead>
                          <tbody>
                            ${ex.results
                              .map(
                                (res) => `
                              <tr>
                                <td><strong>${studentFullName(res.student_name)}</strong></td>
                                ${EXAM_PARTS.map(([key]) => `<td class="tabular">${res[key] ?? '—'}</td>`).join('')}
                                <td class="tabular"><strong>${res.score}</strong> / ${res.hifz === null ? ex.max_score : 400}</td>
                                <td><span class="badge badge-success">${escapeHtml(res.grade)}</span></td>
                                <td style="font-size:0.84rem; color:var(--ink-secondary);">${escapeHtml(res.feedback || '—')}</td>
                              </tr>
                            `
                              )
                              .join('')}
                          </tbody>
                        </table>
                      </div>
                    </div>`
                  : ''
              }
            </div>
          `
            )
            .join('')}
        </div>`
        : `<div class="card empty-state"><h4>لا توجد اختبارات مجدولة</h4></div>`
    }
  `;

  container.querySelector('#add-exam-btn')?.addEventListener('click', openNewExamModal);
  container.querySelectorAll('[data-record-result]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ex = exams.find((x) => x.id === Number(btn.dataset.recordResult));
      if (ex) openResultModal(ex);
    });
  });
  container.querySelectorAll('[data-del-exam]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('هل تريد حذف هذا الاختبار؟')) return;
      try {
        await api.del(`/exams/${btn.dataset.delExam}`);
        showToast('تم حذف الاختبار');
        renderExamsView(container, ctx);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}
