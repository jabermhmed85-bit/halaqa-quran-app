import { api } from '../api.js';
import {
  escapeHtml,
  formatDateAr,
  shortDateAr,
  GRADE_LABELS,
  REC_TYPE_LABELS,
  icons,
  previewCertificateModal,
  studentFullName,
} from '../ui.js';

export async function renderDashboardView(container, ctx) {
  const { user, navigate } = ctx;
  container.innerHTML = `<div class="empty-state">جاري تحميل لوحة المتابعة...</div>`;
  const centers = await api.get('/centers');
  let centerId = ctx.center_id || '';
  let circles = centerId ? await api.get(`/circles?center_id=${centerId}`) : await api.get('/circles');
  let circleId = ctx.circle_id || '';
  const params = new URLSearchParams();
  if (centerId) params.set('center_id', centerId);
  if (circleId) params.set('circle_id', circleId);
  const data = await api.get(`/dashboard${params.toString() ? `?${params}` : ''}`);

  const isTeacher = user.role === 'teacher';
  const isParent = user.role === 'parent';

  const heroTitle = isTeacher
    ? `السلام عليكم، ${user.name}`
    : isParent
      ? `مرحبًا بكم، ${user.name}`
      : `أهلاً بك يا بطل، ${user.name}`;

  const heroDesc = isTeacher
    ? 'ملخص اليوم لحلقاتك القرآنية: متابعة الحضور، تسجيل التسميع الجديد، التخطيط والمنفذ، والاختبارات القادمة.'
    : isParent
      ? 'تابع مسيرة أبنائك في حفظ كتاب الله، الحضور اليومي، تقييمات التسميع، والشهادات المستلمة أولاً بأول.'
      : 'استمر في رحلتك المباركة مع القرآن الكريم — راجع مهامك اليومية، وتقدمك في الحفظ، ومواعيد الاختبارات.';

  const kpiHtml = isTeacher
    ? `
      <div class="kpi-card">
        <div>
          <div class="kpi-label">إجمالي الطلاب</div>
          <div class="kpi-value">${data.kpis.studentCount}</div>
          <div class="kpi-meta">موزعون على ${data.kpis.circleCount} حلقات نشطة</div>
        </div>
        <div class="kpi-icon emerald">${icons.users}</div>
      </div>
      <div class="kpi-card">
        <div>
          <div class="kpi-label">نسبة الحضور العامة</div>
          <div class="kpi-value">${data.kpis.attendanceRate}%</div>
          <div class="kpi-meta">اليوم: ${data.kpis.attendanceToday.present} حاضر • ${data.kpis.attendanceToday.late} متأخر</div>
        </div>
        <div class="kpi-icon gold">${icons.checkSquare}</div>
      </div>
      <div class="kpi-card">
        <div>
          <div class="kpi-label">متوسط إتقان التسميع</div>
          <div class="kpi-value">${data.kpis.avgScore}%</div>
          <div class="kpi-meta">${data.kpis.recitationCount} جلسة تسميع مسجلة</div>
        </div>
        <div class="kpi-icon info">${icons.bookOpen}</div>
      </div>
      <div class="kpi-card">
        <div>
          <div class="kpi-label">الاختبارات القادمة</div>
          <div class="kpi-value">${data.kpis.upcomingExamCount}</div>
          <div class="kpi-meta">${data.kpis.totalCertificates} شهادة تقدير صادرة</div>
        </div>
        <div class="kpi-icon danger">${icons.award}</div>
      </div>
    `
    : `
      <div class="kpi-card">
        <div>
          <div class="kpi-label">${isParent ? 'عدد الأبناء المسجلين' : 'الأجزاء المحفوظة'}</div>
          <div class="kpi-value">${
            isParent
              ? data.kpis.studentCount
              : data.studentsSummary[0]
                ? data.studentsSummary[0].total_juz_memorized
                : 0
          }</div>
          <div class="kpi-meta">${isParent ? `في ${data.kpis.circleCount} حلقات` : escapeHtml(data.studentsSummary[0]?.current_surah || 'بداية الرحلة')}</div>
        </div>
        <div class="kpi-icon emerald">${icons.bookOpen}</div>
      </div>
      <div class="kpi-card">
        <div>
          <div class="kpi-label">نسبة الحضور</div>
          <div class="kpi-value">${data.kpis.attendanceRate}%</div>
          <div class="kpi-meta">التزام ممتاز في الحلقات</div>
        </div>
        <div class="kpi-icon gold">${icons.checkSquare}</div>
      </div>
      <div class="kpi-card">
        <div>
          <div class="kpi-label">متوسط التقييم</div>
          <div class="kpi-value">${data.kpis.avgScore}%</div>
          <div class="kpi-meta">${data.kpis.recitationCount} تسميع ومراجعة</div>
        </div>
        <div class="kpi-icon info">${icons.target}</div>
      </div>
      <div class="kpi-card">
        <div>
          <div class="kpi-label">شهادات التقدير</div>
          <div class="kpi-value">${data.kpis.totalCertificates}</div>
          <div class="kpi-meta">${
            !isParent && data.studentsSummary[0] ? `${data.studentsSummary[0].points} نقطة تحفيزية` : `${data.kpis.upcomingExamCount} اختبارات قادمة`
          }</div>
        </div>
        <div class="kpi-icon danger">${icons.award}</div>
      </div>
    `;

  container.innerHTML = `
    <div class="hero-banner">
      <div>
        <h2>${escapeHtml(heroTitle)}</h2>
        <p>${escapeHtml(heroDesc)}</p>
        <div style="margin-top: 10px; font-size: 0.82rem; color: var(--gold-400);">
          ${escapeHtml(formatDateAr(data.today))}
        </div>
      </div>
      <div class="hero-actions">
        ${
          isTeacher
            ? `
            <button type="button" class="btn btn-gold" data-nav="daily">${icons.checkSquare} المتابعة اليومية</button>
            <button type="button" class="btn btn-secondary" data-nav="centers">${icons.layers} المراكز والحلقات</button>
          `
            : `
            <button type="button" class="btn btn-gold" data-nav="planning">${icons.target} التخطيط</button>
            <button type="button" class="btn btn-secondary" data-nav="exams">${icons.clipboard} الاختبارات</button>
          `
        }
      </div>
    </div>

    <div class="filter-bar hierarchy-filter dashboard-filter">
      <label>المركز
        <select class="form-control" id="dashboard-center">
          <option value="">كل المراكز</option>
          ${centers.map((center) => `<option value="${center.id}" ${Number(centerId) === center.id ? 'selected' : ''}>${escapeHtml(center.name)}</option>`).join('')}
        </select>
      </label>
      <label>الحلقة
        <select class="form-control" id="dashboard-circle">
          <option value="">كل الحلقات</option>
          ${circles.map((circle) => `<option value="${circle.id}" data-center="${circle.center_id || ''}" ${Number(circleId) === circle.id ? 'selected' : ''}>${escapeHtml(circle.name)}</option>`).join('')}
        </select>
      </label>
    </div>
    <div class="kpi-grid">${kpiHtml}</div>

    <div class="quick-actions" aria-label="الإجراءات السريعة">
      ${
        isTeacher
          ? `
            <button type="button" data-nav="daily">${icons.checkSquare}<span><strong>المتابعة اليومية</strong><small>حضور وتسميع ومراجعة الحلقة</small></span></button>
            <button type="button" data-nav="centers">${icons.layers}<span><strong>المراكز والحلقات</strong><small>الهيكل الإداري والإحصائيات</small></span></button>
            <button type="button" data-nav="planning">${icons.target}<span><strong>التخطيط</strong><small>حفظ ومراجعة ودروس وأنشطة</small></span></button>
            <button type="button" data-nav="executed">${icons.checkSquare}<span><strong>المنفذ</strong><small>ما تم تنفيذه فعليًا</small></span></button>
            <button type="button" data-nav="statistics">${icons.barChart}<span><strong>الإحصائيات</strong><small>تحليل التسميع والمراجعة والانضباط</small></span></button>
            <button type="button" data-nav="messages" data-tab="service">${icons.phone}<span><strong>خدمة العملاء</strong><small>التواصل عبر واتساب</small></span></button>
          `
          : isParent
            ? `
              <button type="button" data-nav="students">${icons.users}<span><strong>أبنائي</strong><small>متابعة الحسابات والنتائج</small></span></button>
              <button type="button" data-nav="planning">${icons.target}<span><strong>التخطيط</strong><small>الحفظ والمراجعة والتقدم</small></span></button>
              <button type="button" data-nav="exams">${icons.clipboard}<span><strong>الاختبارات</strong><small>المواعيد والنتائج</small></span></button>
              <button type="button" data-nav="messages" data-tab="service">${icons.phone}<span><strong>خدمة العملاء</strong><small>التواصل عبر واتساب</small></span></button>
            `
            : `
              <button type="button" data-nav="recitation">${icons.bookOpen}<span><strong>ورد الحفظ</strong><small>التسميع والمراجعة</small></span></button>
              <button type="button" data-nav="planning">${icons.target}<span><strong>تخطيطي</strong><small>المهام والمقدار المتبقي</small></span></button>
              <button type="button" data-nav="exams">${icons.clipboard}<span><strong>اختباراتي</strong><small>المواعيد والنتائج</small></span></button>
              <button type="button" data-nav="messages" data-tab="service">${icons.phone}<span><strong>خدمة العملاء</strong><small>التواصل عبر واتساب</small></span></button>
            `
      }
    </div>

    ${isTeacher && data.followupAlerts?.length ? `
      <section class="card stats-alert-card">
        <div class="card-header">
          <div><h3 class="card-title">تنبيهات انقطاع التسميع والمراجعة</h3>
          <p class="card-subtitle">من سجلات المتابعة الفعلية، دون تكرار التنبيه نفسه</p></div>
          <button type="button" class="btn btn-secondary btn-sm" data-nav="statistics">الإحصائيات</button>
        </div>
        <div class="stats-alert-list">
          ${data.followupAlerts.map((alert) => `
            <button type="button" data-alert-student="${alert.student_id}" data-alert-center="${alert.center_id || ''}" data-alert-circle="${alert.circle_id || ''}">
              ${studentFullName(alert.student_name, 'daily-student-name')}
              <span>انقطاع ${escapeHtml(alert.type_label)} ${alert.days} ${alert.days === 1 ? 'يوم' : 'أيام'} متتالية • ${escapeHtml(alert.circle_name || '')}</span>
            </button>`).join('')}
        </div>
      </section>` : ''}

    ${isTeacher && data.planningSummary ? `
      <section class="card planning-overview">
        <div class="card-header">
          <div><h3 class="card-title">التخطيط والمنفذ</h3><p class="card-subtitle">نظرة سريعة على المخطط وما نُفذ فعليًا</p></div>
          <div class="card-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-nav="planning">التخطيط</button>
            <button type="button" class="btn btn-secondary btn-sm" data-nav="executed">المنفذ</button>
          </div>
        </div>
        <div class="planning-overview-stats">
          <div><span>خطط نشطة</span><strong>${data.planningSummary.active_plan_count}</strong></div>
          <div><span>بانتظار التنفيذ</span><strong>${data.planningSummary.planned_count}</strong></div>
          <div><span>منفذ</span><strong>${data.planningSummary.executed_count}</strong></div>
          <div><span>مؤجل</span><strong>${data.planningSummary.postponed_count}</strong></div>
        </div>
        ${data.upcomingSchedule?.length ? `<div class="item-list">${data.upcomingSchedule.map((item) => `
          <div class="list-row"><div><strong>${escapeHtml(item.title)}</strong><small>${item.kind === 'lesson' ? 'درس' : 'نشاط'} • ${escapeHtml(item.circle_name || 'جميع الحلقات')}</small></div><span class="badge badge-info">${shortDateAr(item.date)}</span></div>`).join('')}</div>` : ''}
      </section>` : ''}

    <div class="grid-dashboard">
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">أحدث جلسات التسميع والمراجعة</h3>
            <p class="card-subtitle">سجل محفوظ في قاعدة البيانات مع التقييمات والملاحظات</p>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-nav="recitation">عرض الكل</button>
        </div>
        ${
          data.recentRecitations.length
            ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الطالب</th>
                  <th>النوع</th>
                  <th>المقدار</th>
                  <th>التقدير</th>
                  <th>التاريخ</th>
                </tr>
              </thead>
              <tbody>
                ${data.recentRecitations
                  .map((r) => {
                    const t = REC_TYPE_LABELS[r.type] || { label: r.type, badge: 'badge-neutral' };
                    const g = GRADE_LABELS[r.grade] || { label: r.grade, badge: 'badge-neutral' };
                    return `
                    <tr>
                      <td><strong>${studentFullName(r.student_name)}</strong></td>
                      <td><span class="badge ${t.badge}">${t.label}</span></td>
                      <td>${escapeHtml(r.surah_name)} <span style="color:var(--ink-muted)">(${r.ayah_from}-${r.ayah_to})</span></td>
                      <td><span class="badge ${g.badge}">${g.label} • ${r.score}%</span></td>
                      <td style="color:var(--ink-muted); font-size:0.84rem">${shortDateAr(r.date)}</td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>`
            : `<div class="empty-state">لا توجد جلسات تسميع مسجلة بعد.</div>`
        }
      </div>

      <div style="display:flex; flex-direction:column; gap:18px;">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">الاختبارات القادمة</h3>
            <button type="button" class="btn btn-ghost btn-sm" data-nav="exams">الجدول الكامل</button>
          </div>
          ${
            data.upcomingExams.length
              ? `<div class="item-list">
                ${data.upcomingExams
                  .map(
                    (e) => `
                  <div class="list-row">
                    <div>
                      <div style="font-weight:600; color:var(--emerald-900);">${escapeHtml(e.title)}</div>
                      <div style="font-size:0.8rem; color:var(--ink-muted);">${escapeHtml(e.scope)} • ${escapeHtml(e.circle_name || 'جميع الحلقات')}</div>
                    </div>
                    <span class="badge badge-gold">${shortDateAr(e.exam_date)}</span>
                  </div>
                `
                  )
                  .join('')}
              </div>`
              : `<div class="empty-state" style="padding:18px">لا توجد اختبارات مجدولة قريبًا.</div>`
          }
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">التخطيط النشط</h3>
            <button type="button" class="btn btn-ghost btn-sm" data-nav="planning">فتح التخطيط</button>
          </div>
          ${
            data.activePlans.length
              ? `<div class="item-list">
                ${data.activePlans
                  .map(
                    (p) => `
                  <div style="padding:10px 0; border-bottom:1px solid var(--border-subtle);">
                    <div style="display:flex; justify-content:space-between; gap:8px; margin-bottom:4px;">
                      <strong style="font-size:0.9rem">${escapeHtml(p.title)}</strong>
                      <span class="tabular" style="font-size:0.82rem; font-weight:700; color:var(--emerald-700);">${p.progress_percent}%</span>
                    </div>
                    <div style="font-size:0.78rem; color:var(--ink-muted); margin-bottom:6px;">
                      ${studentFullName(p.student_name)} • ${escapeHtml(p.daily_target)}
                    </div>
                    <div class="progress-track">
                      <div class="progress-fill" style="width:${p.progress_percent}%"></div>
                    </div>
                  </div>
                `
                  )
                  .join('')}
              </div>`
              : `<div class="empty-state" style="padding:18px">لا يوجد تخطيط نشط حاليًا.</div>`
          }
        </div>
      </div>
    </div>

    ${
      data.recentCertificates.length
        ? `
      <div class="card mt-18">
        <div class="card-header">
          <div>
            <h3 class="card-title">أحدث شهادات التقدير</h3>
            <p class="card-subtitle">يمكنك معاينة وطباعة الشهادات مباشرة</p>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-nav="reports">كل الشهادات</button>
        </div>
        <div class="grid-3">
          ${data.recentCertificates
            .map(
              (c) => `
            <div style="border:1px solid #e7d9b8; background:var(--gold-50); border-radius:var(--radius-md); padding:16px; display:flex; flex-direction:column; gap:8px;">
              <div style="display:flex; align-items:center; justify-content:space-between;">
                <span class="badge badge-gold">شهادة تقدير</span>
                <span style="font-size:0.76rem; color:var(--ink-muted)">${shortDateAr(c.issued_date)}</span>
              </div>
              <div style="font-weight:700; color:var(--emerald-900);">${escapeHtml(c.title)}</div>
              <div style="font-size:0.86rem; color:var(--ink-secondary);">${studentFullName(c.student_name)}</div>
              <button type="button" class="btn btn-secondary btn-sm mt-auto" data-preview-cert="${c.id}">
                ${icons.eye} معاينة وطباعة
              </button>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `
        : ''
    }
  `;

  container.querySelector('#dashboard-center')?.addEventListener('change', (event) => {
    renderDashboardView(container, { ...ctx, center_id: event.target.value || undefined, circle_id: undefined });
  });
  container.querySelector('#dashboard-circle')?.addEventListener('change', (event) => {
    const option = event.target.selectedOptions[0];
    renderDashboardView(container, {
      ...ctx,
      center_id: option?.dataset.center || centerId || undefined,
      circle_id: event.target.value || undefined,
    });
  });
  container.querySelectorAll('[data-alert-student]').forEach((el) => {
    el.addEventListener('click', () => navigate('daily', {
      center_id: el.dataset.alertCenter ? Number(el.dataset.alertCenter) : undefined,
      circle_id: el.dataset.alertCircle ? Number(el.dataset.alertCircle) : undefined,
      student_id: Number(el.dataset.alertStudent),
    }));
  });
  container.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => navigate(
      el.dataset.nav,
      el.dataset.tab ? { initialTab: el.dataset.tab } : undefined
    ));
  });
  container.querySelectorAll('[data-preview-cert]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cert = data.recentCertificates.find((x) => x.id === Number(btn.dataset.previewCert));
      if (cert) previewCertificateModal(cert);
    });
  });
}
