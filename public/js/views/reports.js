import { api } from '../api.js';
import {
  escapeHtml,
  todayIso,
  shortDateAr,
  formatDateAr,
  GRADE_LABELS,
  REC_TYPE_LABELS,
  icons,
  openModal,
  showToast,
  previewCertificateModal,
  studentFullName,
} from '../ui.js';

export async function renderReportsView(container, ctx) {
  const { user } = ctx;
  const isTeacher = user.role === 'teacher';
  const [report, certificates, students] = await Promise.all([
    api.get('/reports/overview'),
    api.get('/certificates'),
    api.get('/students'),
  ]);

  let activeTab = 'analytics';

  function openNewCertModal() {
    openModal({
      title: 'إصدار شهادة تقدير جديدة',
      bodyHtml: `
        <form id="cert-form">
          <div class="form-group">
            <label class="form-label">الطالب المكرّم</label>
            <select class="form-control" name="student_id" required>
              ${students.map((s) => `<option value="${s.id}">${escapeHtml(s.full_name)} (${s.total_juz_memorized} جزء)</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">عنوان الشهادة</label>
            <input class="form-control" name="title" required value="شهادة تميز في الحفظ والمواظبة" />
          </div>
          <div class="form-group">
            <label class="form-label">المقدار / السورة أو الجزء</label>
            <input class="form-control" name="surah_or_juz" placeholder="مثال: إتمام جزء عمّ" />
          </div>
          <div class="form-group">
            <label class="form-label">سبب التكريم وعبارة التقدير</label>
            <textarea class="form-control" name="reason" required>لتميزه في الحفظ والمراجعة والتزامه بحضور الحلقة وتفوقه في التسميع اليومي.</textarea>
          </div>
          <div class="form-group">
            <label class="form-label">تاريخ الإصدار</label>
            <input class="form-control" type="date" name="issued_date" value="${todayIso()}" />
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="cf-cancel">إلغاء</button>
            <button type="submit" class="btn btn-primary">${icons.award} إصدار الشهادة وإشعار الطالب</button>
          </div>
        </form>
      `,
      onMount: (root, close) => {
        root.querySelector('#cf-cancel')?.addEventListener('click', close);
        root.querySelector('#cert-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const payload = Object.fromEntries(new FormData(e.target).entries());
          try {
            const created = await api.post('/certificates', payload);
            showToast('تم إصدار شهادة التقدير ومنح الطالب +25 نقطة');
            close();
            await renderReportsView(container, ctx);
            previewCertificateModal(created);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      },
    });
  }

  function draw() {
    const gradeTotal = report.gradeDistribution.reduce((sum, g) => sum + g.cnt, 0) || 1;
    const typeTotal = report.recitationByType.reduce((sum, t) => sum + t.cnt, 0) || 1;

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">التقارير والإحصائيات وشهادات التقدير</h2>
          <p class="section-desc">تحليل أداء الحضور والتسميع ولوحة الشرف وإصدار شهادات جاهزة للطباعة</p>
        </div>
        ${
          isTeacher
            ? `<button type="button" class="btn btn-gold" id="issue-cert-btn">${icons.award} إصدار شهادة تقدير</button>`
            : ''
        }
      </div>

      <div class="view-tabs">
        <button type="button" class="view-tab ${activeTab === 'analytics' ? 'active' : ''}" data-rep-tab="analytics">التقارير والإحصائيات</button>
        <button type="button" class="view-tab ${activeTab === 'certificates' ? 'active' : ''}" data-rep-tab="certificates">شهادات التقدير (${certificates.length})</button>
      </div>

      ${
        activeTab === 'analytics'
          ? `
        <div class="grid-2 mb-18">
          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">حركة الحضور خلال آخر 7 أيام</h3>
                <p class="card-subtitle">توزيع حالات الحضور والتأخر والعذر والغياب</p>
              </div>
            </div>
            ${
              report.attendanceByDay.length
                ? `
              <div class="bar-chart">
                ${report.attendanceByDay
                  .map((d) => {
                    const tot = d.present + d.late + d.excused + d.absent || 1;
                    return `
                    <div class="bar-col" title="حاضر: ${d.present} | متأخر: ${d.late} | بعذر: ${d.excused} | غائب: ${d.absent}">
                      <div class="bar-stack">
                        <div class="bar-seg-present" style="height:${(d.present / tot) * 100}%"></div>
                        <div class="bar-seg-late" style="height:${(d.late / tot) * 100}%"></div>
                        <div class="bar-seg-excused" style="height:${(d.excused / tot) * 100}%"></div>
                        <div class="bar-seg-absent" style="height:${(d.absent / tot) * 100}%"></div>
                      </div>
                      <span class="bar-label">${shortDateAr(d.date)}</span>
                    </div>`;
                  })
                  .join('')}
              </div>
              <div style="display:flex; gap:14px; justify-content:center; flex-wrap:wrap; font-size:0.78rem; color:var(--ink-secondary); margin-top:8px;">
                <span><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:var(--emerald-600);margin-left:4px;"></i>حاضر</span>
                <span><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:var(--gold-500);margin-left:4px;"></i>متأخر</span>
                <span><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:#3b7ea1;margin-left:4px;"></i>بعذر</span>
                <span><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:#c54848;margin-left:4px;"></i>غائب</span>
              </div>`
                : `<div class="empty-state">لا توجد بيانات حضور كافية.</div>`
            }
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">توزيع تقديرات التسميع</h3>
                <p class="card-subtitle">تحليل مستوى الإتقان وتنوع الجلسات</p>
              </div>
            </div>
            <div style="display:flex; flex-direction:column; gap:12px; margin-bottom:20px;">
              ${(() => {
                const gradeOrder = { excellent: 0, very_good: 1, good: 2, needs_review: 3 };
                return [...report.gradeDistribution].sort(
                  (a, b) => (gradeOrder[a.grade] ?? 9) - (gradeOrder[b.grade] ?? 9)
                );
              })()
                .map((g) => {
                  const meta = GRADE_LABELS[g.grade] || { label: g.grade, badge: 'badge-neutral' };
                  const pct = Math.round((g.cnt / gradeTotal) * 100);
                  return `
                  <div>
                    <div style="display:flex; justify-content:space-between; font-size:0.86rem; margin-bottom:4px;">
                      <span class="badge ${meta.badge}">${meta.label}</span>
                      <span class="tabular"><strong>${g.cnt}</strong> جلسة (${pct}%)</span>
                    </div>
                    <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
                  </div>`;
                })
                .join('') || '<div class="empty-state" style="padding:16px">لا توجد تقييمات بعد.</div>'}
            </div>
            <div style="border-top:1px solid var(--border-subtle); padding-top:12px; display:flex; flex-wrap:wrap; gap:8px;">
              ${report.recitationByType
                .map((t) => {
                  const meta = REC_TYPE_LABELS[t.type] || { label: t.type, badge: 'badge-neutral' };
                  return `<span class="badge ${meta.badge}">${meta.label}: ${t.cnt} (${Math.round((t.cnt / typeTotal) * 100)}%)</span>`;
                })
                .join('')}
            </div>
          </div>
        </div>

        <div class="card mb-18">
          <div class="card-header">
            <h3 class="card-title">لوحة الشرف وترتيب الطلاب</h3>
            <span class="badge badge-gold">حسب النقاط والأجزاء المحفوظة</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الترتيب</th>
                  <th>الطالب</th>
                  <th>الحلقة</th>
                  <th>المحفوظ</th>
                  <th>متوسط التسميع</th>
                  <th>الحضور</th>
                  <th>النقاط</th>
                </tr>
              </thead>
              <tbody>
                ${report.topStudents
                  .map(
                    (s, idx) => `
                  <tr>
                    <td class="tabular"><strong>${idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`}</strong></td>
                    <td><strong>${studentFullName(s.full_name)}</strong></td>
                    <td>${escapeHtml(s.circle_name || '—')}</td>
                    <td class="tabular">${s.total_juz_memorized} جزء</td>
                    <td class="tabular"><span class="badge badge-emerald">${s.avg_score || 0}%</span></td>
                    <td class="tabular">${s.attendance_rate || 0}%</td>
                    <td class="tabular"><span class="badge badge-gold">${s.points}</span></td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>

        ${
          isTeacher
            ? `<div class="card">
                <div class="card-header">
                  <h3 class="card-title">مقارنة أداء الحلقات</h3>
                </div>
                <div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>الحلقة</th>
                        <th>المستوى</th>
                        <th>الطلاب</th>
                        <th>متوسط الأجزاء</th>
                        <th>متوسط التسميع</th>
                        <th>نسبة الحضور</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${report.circlesPerformance
                        .map(
                          (c) => `
                        <tr>
                          <td><strong>${escapeHtml(c.name)}</strong></td>
                          <td><span class="badge badge-neutral">${escapeHtml(c.level)}</span></td>
                          <td class="tabular">${c.student_count || 0}</td>
                          <td class="tabular">${c.avg_juz || 0} جزء</td>
                          <td class="tabular"><span class="badge badge-success">${c.avg_score || 0}%</span></td>
                          <td class="tabular">${c.attendance_rate || 0}%</td>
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
      `
          : `
        ${
          certificates.length
            ? `<div class="grid-2">
                ${certificates
                  .map(
                    (c) => `
                  <div class="card" style="border-color:#e4d3af; background:linear-gradient(180deg,#fffdf8,#fcf7ea); display:flex; flex-direction:column; gap:10px;">
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                      <span class="badge badge-gold">شهادة تقدير</span>
                      <span style="font-size:0.8rem; color:var(--ink-muted);">${formatDateAr(c.issued_date)}</span>
                    </div>
                    <h3 class="serif-title" style="font-size:1.5rem; color:var(--emerald-900);">${escapeHtml(c.title)}</h3>
                    <div style="font-weight:700; color:var(--gold-700);">${studentFullName(c.student_name)}</div>
                    <p style="font-size:0.88rem; color:var(--ink-secondary); flex:1;">${escapeHtml(c.reason)}</p>
                    <div style="font-size:0.8rem; color:var(--ink-muted);">
                      ${escapeHtml(c.circle_name)} • ${escapeHtml(c.teacher_name)}
                    </div>
                    <div style="display:flex; gap:8px; margin-top:6px;">
                      <button type="button" class="btn btn-primary btn-sm" data-view-cert="${c.id}">${icons.printer} معاينة وطباعة</button>
                      ${
                        isTeacher
                          ? `<button type="button" class="btn btn-danger-ghost btn-sm" data-del-cert="${c.id}">${icons.trash} حذف</button>`
                          : ''
                      }
                    </div>
                  </div>
                `
                  )
                  .join('')}
              </div>`
            : `<div class="card empty-state"><h4>لا توجد شهادات تقدير صادرة بعد</h4></div>`
        }
      `
      }
    `;

    container.querySelector('#issue-cert-btn')?.addEventListener('click', openNewCertModal);
    container.querySelectorAll('[data-rep-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.repTab;
        draw();
      });
    });
    container.querySelectorAll('[data-view-cert]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cert = certificates.find((x) => x.id === Number(btn.dataset.viewCert));
        if (cert) previewCertificateModal(cert);
      });
    });
    container.querySelectorAll('[data-del-cert]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('هل تريد حذف هذه الشهادة؟')) return;
        try {
          await api.del(`/certificates/${btn.dataset.delCert}`);
          showToast('تم حذف الشهادة');
          renderReportsView(container, ctx);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  draw();
}
