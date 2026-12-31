import { api } from '../api.js';
import {
  escapeHtml,
  initials,
  icons,
  openModal,
  showToast,
  formatDateAr,
  GRADE_LABELS,
  ATT_LABELS,
  previewCertificateModal,
  studentFullName,
  todayIso,
} from '../ui.js';
import { SURAHS } from '../surahs-data.js';

export async function renderStudentsView(container, ctx) {
  const { user, navigate } = ctx;
  const isTeacher = user.role === 'teacher';
  const [centers, circles, parents] = await Promise.all([
    api.get('/centers'),
    api.get('/circles'),
    isTeacher ? api.get('/parents') : Promise.resolve([]),
  ]);

  let filterCenter = ctx.center_id ? String(ctx.center_id) : '';
  let filterCircle = ctx.circle_id ? String(ctx.circle_id) : '';
  let filterLevel = '';
  let searchQ = '';

  async function loadAndRenderTable() {
    const params = new URLSearchParams();
    if (filterCenter) params.set('center_id', filterCenter);
    if (filterCircle) params.set('circle_id', filterCircle);
    if (filterLevel) params.set('level', filterLevel);
    if (searchQ) params.set('q', searchQ);
    const students = await api.get(`/students?${params.toString()}`);

    const listEl = container.querySelector('#students-table-holder');
    if (!listEl) return;

    if (!students.length) {
      listEl.innerHTML = `<div class="empty-state"><h4>لا يوجد طلاب مطابقون للبحث</h4></div>`;
      return;
    }

    listEl.innerHTML = `
      <div class="table-wrap">
        <table class="students-table">
          <thead>
            <tr>
              <th>الطالب</th>
              <th>المركز / الحلقة</th>
              <th>المستوى</th>
              <th>مقدار الحفظ</th>
              <th>آخر سورة</th>
              <th>الحضور</th>
              <th>النقاط</th>
              <th>إجراءات</th>
            </tr>
          </thead>
          <tbody>
            ${students
              .map((s) => {
                const attPct = s.total_days ? Math.round((s.attended_days / s.total_days) * 100) : 0;
                return `
                <tr>
                  <td>
                    <div style="display:flex; align-items:center; gap:10px;">
                      <div class="avatar avatar-emerald">${escapeHtml(initials(s.full_name))}</div>
                      <div>
                        <div style="font-weight:700; color:var(--emerald-900);">${studentFullName(s.full_name)}</div>
                        <div style="font-size:0.76rem; color:var(--ink-muted);">${escapeHtml(s.guardian_name || '—')} ${s.guardian_phone ? `• ${escapeHtml(s.guardian_phone)}` : ''}</div>
                      </div>
                    </div>
                  </td>
                  <td>${escapeHtml(s.center_name || 'غير محدد')}<div style="font-size:0.78rem; color:var(--ink-muted);">${escapeHtml(s.circle_name || 'بدون حلقة')}</div></td>
                  <td><span class="badge badge-emerald">${escapeHtml(s.level)}</span></td>
                  <td class="tabular"><strong>${s.total_juz_memorized}</strong> جزء</td>
                  <td>${escapeHtml(s.current_surah)} <span style="color:var(--ink-muted)">(${s.current_ayah})</span></td>
                  <td class="tabular"><span class="badge ${attPct >= 85 ? 'badge-success' : 'badge-warning'}">${attPct}%</span></td>
                  <td class="tabular"><span class="badge badge-gold">${s.points}</span></td>
                  <td>
                    <div style="display:flex; gap:4px;">
                      <button type="button" class="btn btn-secondary btn-sm" data-view-student="${s.id}">${icons.eye} الملف</button>
                      <button type="button" class="btn btn-ghost btn-sm" data-student-history="${s.id}">سجل المتابعة</button>
                      ${s.guardian_phone ? `<a class="icon-btn" href="https://wa.me/${String(s.guardian_phone).replace(/\\D/g, '')}" target="_blank" rel="noopener" title="التواصل عبر واتساب">${icons.phone}</a>` : ''}
                      ${
                        isTeacher
                          ? `<button type="button" class="icon-btn" data-edit-student="${s.id}" title="تعديل">${icons.edit}</button>
                             <button type="button" class="icon-btn" style="color:var(--status-danger)" data-del-student="${s.id}" title="حذف">${icons.trash}</button>`
                          : ''
                      }
                    </div>
                  </td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    listEl.querySelectorAll('[data-student-history]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const student = students.find((item) => item.id === Number(btn.dataset.studentHistory));
        navigate('daily', {
          center_id: student?.center_id,
          circle_id: student?.circle_id,
          student_id: student?.id,
        });
      });
    });
    listEl.querySelectorAll('[data-view-student]').forEach((btn) => {
      btn.addEventListener('click', () => openStudentProfile(Number(btn.dataset.viewStudent)));
    });
    listEl.querySelectorAll('[data-edit-student]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = students.find((x) => x.id === Number(btn.dataset.editStudent));
        if (s) openStudentForm(s);
      });
    });
    listEl.querySelectorAll('[data-del-student]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('هل تريد حذف سجل هذا الطالب وجميع سجلاته المرتبطة؟')) return;
        try {
          await api.del(`/students/${btn.dataset.delStudent}`);
          showToast('تم حذف سجل الطالب');
          loadAndRenderTable();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  function openStudentForm(existing = null) {
    const selectedCenterId = Number(existing?.center_id || filterCenter || centers[0]?.id || 0);
    const selectedCircle = circles.find((circle) => circle.id === Number(existing?.circle_id));
    openModal({
      title: existing ? 'تعديل بيانات الطالب' : 'إضافة طالب جديد',
      size: 'lg',
      bodyHtml: `
        <form id="student-form">
          <p class="section-desc">الاسم الكامل فقط مطلوب للإضافة السريعة، وبقية الحقول اختيارية ويمكن إكمالها لاحقًا.</p>
          <fieldset class="student-form-section">
            <legend>البيانات الشخصية</legend>
            <div class="form-grid">
              <div class="form-group full">
                <label class="form-label">الاسم الكامل للطالب *</label>
                <input class="form-control" name="full_name" required value="${escapeHtml(existing?.full_name || '')}" placeholder="الاسم الرباعي" />
              </div>
              <div class="form-group">
                <label class="form-label">تاريخ الميلاد</label>
                <input class="form-control" name="birth_date" type="date" value="${escapeHtml(existing?.birth_date || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label">العمر (محسوب تلقائيًا من تاريخ الميلاد)</label>
                <input class="form-control" name="age" type="number" min="0" max="120" value="${existing?.age ?? ''}" placeholder="اختياري" />
              </div>
              <div class="form-group">
                <label class="form-label">السكن</label>
                <input class="form-control" name="residence" value="${escapeHtml(existing?.residence || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label">المنطقة</label>
                <input class="form-control" name="area" value="${escapeHtml(existing?.area || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label">هاتف الطالب إن وجد</label>
                <input class="form-control" name="student_phone" inputmode="tel" value="${escapeHtml(existing?.student_phone || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label">المستوى في الحلقة</label>
                <select class="form-control" name="level">
                  ${['مبتدئ', 'متوسط', 'متقدم']
                    .map((lvl) => `<option value="${lvl}" ${existing?.level === lvl ? 'selected' : ''}>${lvl}</option>`)
                    .join('')}
                </select>
              </div>
            </div>
          </fieldset>
          <fieldset class="student-form-section">
            <legend>البيانات التعليمية</legend>
            <div class="form-grid">
              <div class="form-group">
                <label class="form-label">المدرسة</label>
                <input class="form-control" name="school_name" value="${escapeHtml(existing?.school_name || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label">الصف</label>
                <input class="form-control" name="school_grade" value="${escapeHtml(existing?.school_grade || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label">المرحلة</label>
                <input class="form-control" name="school_stage" value="${escapeHtml(existing?.school_stage || '')}" placeholder="ابتدائية / متوسطة / ثانوية" />
              </div>
            </div>
          </fieldset>
          <fieldset class="student-form-section">
            <legend>بيانات الحلقة</legend>
            <div class="form-grid">
              <div class="form-group">
                <label class="form-label">المركز</label>
                <select class="form-control" name="center_id" id="student-center">
                  <option value="">غير محدد حاليًا</option>
                  ${centers.map((center) => `<option value="${center.id}" ${selectedCenterId === center.id ? 'selected' : ''}>${escapeHtml(center.name)}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">الحلقة</label>
                <select class="form-control" name="circle_id" id="student-circle">
                  <option value="" data-teacher="">بدون حلقة حالياً</option>
                  ${circles
                    .map((c) => `<option value="${c.id}" data-center="${c.center_id || ''}" data-teacher="${escapeHtml(c.teacher_name || '')}" ${Number(existing?.circle_id) === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`)
                    .join('')}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">اسم المعلم</label>
                <input class="form-control" id="student-teacher" readonly value="${escapeHtml(existing?.teacher_name || selectedCircle?.teacher_name || '')}" placeholder="يظهر تلقائيًا من الحلقة" />
              </div>
              <div class="form-group">
                <label class="form-label">تاريخ الالتحاق</label>
                <input class="form-control" name="joined_at" type="date" value="${escapeHtml(String(existing?.joined_at || todayIso()).slice(0, 10))}" />
              </div>
            </div>
          </fieldset>
          <fieldset class="student-form-section">
            <legend>بيانات ولي الأمر</legend>
            <div class="form-grid">
              <div class="form-group">
                <label class="form-label">اسم ولي الأمر</label>
                <input class="form-control" name="guardian_name" value="${escapeHtml(existing?.guardian_name || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label">هاتف ولي الأمر</label>
                <input class="form-control" name="guardian_phone" inputmode="tel" value="${escapeHtml(existing?.guardian_phone || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label">صلة القرابة</label>
                <input class="form-control" name="guardian_relation" value="${escapeHtml(existing?.guardian_relation || '')}" placeholder="أب / أم / أخ..." />
              </div>
              <div class="form-group">
                <label class="form-label">ربط بحساب ولي أمر</label>
                <select class="form-control" name="parent_id">
                  <option value="">غير مرتبط بحساب</option>
                  ${parents
                    .map((p) => `<option value="${p.id}" ${Number(existing?.parent_id) === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`)
                    .join('')}
                </select>
              </div>
            </div>
          </fieldset>
          <fieldset class="student-form-section">
            <legend>الحفظ الحالي والملاحظات</legend>
            <div class="form-grid">
              <div class="form-group">
                <label class="form-label">الأجزاء المحفوظة</label>
                <input class="form-control" name="total_juz_memorized" type="number" step="0.5" min="0" max="30" value="${existing?.total_juz_memorized ?? 0}" />
              </div>
              <div class="form-group">
                <label class="form-label">السورة الحالية</label>
                <select class="form-control" name="current_surah">
                  ${SURAHS.map(
                    (s) => `<option value="${s.name}" ${existing?.current_surah === s.name ? 'selected' : ''}>${s.id}. ${s.name}</option>`
                  ).join('')}
                </select>
              </div>
              <div class="form-group full">
                <label class="form-label">ملاحظات تربوية وتعليمية</label>
                <textarea class="form-control" name="notes">${escapeHtml(existing?.notes || '')}</textarea>
              </div>
            </div>
          </fieldset>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="st-cancel">إلغاء</button>
            <button type="submit" class="btn btn-primary">${existing ? 'حفظ التعديلات' : 'إضافة الطالب'}</button>
          </div>
        </form>
      `,
      onMount: (root, close) => {
        const centerSelect = root.querySelector('#student-center');
        const circleSelect = root.querySelector('#student-circle');
        const teacherInput = root.querySelector('#student-teacher');
        const birthInput = root.querySelector('[name="birth_date"]');
        const ageInput = root.querySelector('[name="age"]');
        const syncAge = () => {
          if (!birthInput.value) {
            ageInput.readOnly = false;
            return;
          }
          const birth = new Date(`${birthInput.value}T00:00:00`);
          const now = new Date();
          let age = now.getFullYear() - birth.getFullYear();
          if (now.getMonth() < birth.getMonth() ||
              (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate())) age -= 1;
          ageInput.value = Math.max(0, age);
          ageInput.readOnly = true;
        };
        const syncCircles = () => {
          circleSelect.querySelectorAll('option[data-center]').forEach((option) => {
            option.hidden = Boolean(centerSelect.value) && option.dataset.center !== centerSelect.value;
          });
          if (circleSelect.selectedOptions[0]?.hidden) circleSelect.value = '';
          teacherInput.value = circleSelect.selectedOptions[0]?.dataset.teacher || '';
        };
        centerSelect?.addEventListener('change', syncCircles);
        circleSelect?.addEventListener('change', () => {
          const circle = circles.find((item) => item.id === Number(circleSelect.value));
          if (circle?.center_id) centerSelect.value = String(circle.center_id);
          syncCircles();
        });
        birthInput?.addEventListener('change', syncAge);
        syncCircles();
        syncAge();
        root.querySelector('#st-cancel')?.addEventListener('click', close);
        root.querySelector('#student-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const payload = Object.fromEntries(fd.entries());
          try {
            if (existing) {
              await api.put(`/students/${existing.id}`, payload);
              showToast('تم تحديث بيانات الطالب');
            } else {
              await api.post('/students', payload);
              showToast('تمت إضافة الطالب بنجاح');
            }
            close();
            loadAndRenderTable();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      },
    });
  }

  async function openStudentProfile(studentId) {
    const data = await api.get(`/students/${studentId}`);
    const s = data.student;
    openModal({
      title: `ملف الطالب: ${s.full_name}`,
      size: 'lg',
      bodyHtml: `
        <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:14px; background:var(--bg-surface-soft); padding:16px; border-radius:var(--radius-md); margin-bottom:16px;">
          <div style="display:flex; align-items:center; gap:12px;">
            <div class="avatar avatar-lg">${escapeHtml(initials(s.full_name))}</div>
            <div>
              <h3 style="color:var(--emerald-900);">${studentFullName(s.full_name)}</h3>
              <div style="font-size:0.84rem; color:var(--ink-secondary);">
                ${escapeHtml(s.center_name || 'بدون مركز')} • ${escapeHtml(s.circle_name || 'بدون حلقة')} • المستوى: ${escapeHtml(s.level)} • العمر: ${s.age} سنة
              </div>
              <div style="font-size:0.8rem; color:var(--ink-muted); margin-top:2px;">
                مقدار الحفظ: <strong>${s.total_juz_memorized} جزء</strong> • آخر موضع: ${escapeHtml(s.current_surah)} (آية ${s.current_ayah})
              </div>
            </div>
          </div>
          <div class="badge badge-gold" style="font-size:0.95rem; padding:6px 14px;">${s.points} نقطة</div>
        </div>

        ${s.notes ? `<div style="margin-bottom:16px; padding:12px 14px; background:var(--emerald-50); border-radius:var(--radius-sm); font-size:0.88rem; color:var(--emerald-900);"><strong>ملاحظة المعلم:</strong> ${escapeHtml(s.notes)}</div>` : ''}

        <div class="student-profile-grid">
          <div><span>تاريخ الميلاد</span><strong>${s.birth_date ? formatDateAr(s.birth_date) : 'غير مسجل'}</strong></div>
          <div><span>العمر</span><strong>${s.age ?? 'غير مسجل'}${s.age != null ? ' سنة' : ''}</strong></div>
          <div><span>السكن</span><strong>${escapeHtml(s.residence || 'غير مسجل')}</strong></div>
          <div><span>المنطقة</span><strong>${escapeHtml(s.area || 'غير مسجلة')}</strong></div>
          <div><span>هاتف الطالب</span><strong>${escapeHtml(s.student_phone || 'غير مسجل')}</strong></div>
          <div><span>المدرسة</span><strong>${escapeHtml(s.school_name || 'غير مسجلة')}</strong></div>
          <div><span>الصف</span><strong>${escapeHtml(s.school_grade || 'غير مسجل')}</strong></div>
          <div><span>المرحلة</span><strong>${escapeHtml(s.school_stage || 'غير مسجلة')}</strong></div>
          <div><span>المركز</span><strong>${escapeHtml(s.center_name || 'غير محدد')}</strong></div>
          <div><span>الحلقة</span><strong>${escapeHtml(s.circle_name || 'بدون حلقة')}</strong></div>
          <div><span>اسم المعلم</span><strong>${escapeHtml(s.teacher_name || 'غير مسجل')}</strong></div>
          <div><span>تاريخ الالتحاق</span><strong>${s.joined_at ? formatDateAr(String(s.joined_at).slice(0, 10)) : 'غير مسجل'}</strong></div>
          <div><span>ولي الأمر</span><strong>${escapeHtml(s.guardian_name || 'غير مسجل')}</strong></div>
          <div><span>هاتف ولي الأمر</span><strong>${escapeHtml(s.guardian_phone || 'غير مسجل')}</strong></div>
          <div><span>صلة القرابة</span><strong>${escapeHtml(s.guardian_relation || 'غير مسجلة')}</strong></div>
        </div>

        <div class="grid-2" style="margin-bottom:16px;">
          <div>
            <h4 style="margin-bottom:8px; color:var(--emerald-900);">أحدث التسميع (${data.recitations.length})</h4>
            <div class="item-list">
              ${
                data.recitations.slice(0, 5).map((r) => {
                  const g = GRADE_LABELS[r.grade] || { label: r.grade, badge: 'badge-neutral' };
                  return `<div class="list-row">
                    <div>
                      <div style="font-weight:600; font-size:0.88rem;">${escapeHtml(r.surah_name)} (${r.ayah_from}-${r.ayah_to})</div>
                      <div style="font-size:0.76rem; color:var(--ink-muted);">${formatDateAr(r.date)}</div>
                    </div>
                    <span class="badge ${g.badge}">${g.label} ${r.score}%</span>
                  </div>`;
                }).join('') || '<div style="color:var(--ink-muted); font-size:0.86rem;">لا يوجد سجل تسميع.</div>'
              }
            </div>
          </div>
          <div>
            <h4 style="margin-bottom:8px; color:var(--emerald-900);">سجل الحضور الأخير</h4>
            <div class="item-list">
              ${
                data.attendance.slice(0, 5).map((a) => {
                  const st = ATT_LABELS[a.status] || { label: a.status, badge: 'badge-neutral' };
                  return `<div class="list-row">
                    <span style="font-size:0.86rem;">${formatDateAr(a.date)}</span>
                    <span class="badge ${st.badge}">${st.label}</span>
                  </div>`;
                }).join('') || '<div style="color:var(--ink-muted); font-size:0.86rem;">لا يوجد سجل حضور.</div>'
              }
            </div>
          </div>
        </div>

        ${
          data.certificates.length
            ? `<div>
                <h4 style="margin-bottom:8px; color:var(--emerald-900);">شهادات التقدير</h4>
                <div style="display:flex; flex-wrap:wrap; gap:8px;">
                  ${data.certificates
                    .map(
                      (c) => `<button type="button" class="btn btn-secondary btn-sm" data-cert-id="${c.id}">${icons.award} ${escapeHtml(c.title)}</button>`
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }
      `,
      onMount: (root) => {
        root.querySelectorAll('[data-cert-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const cert = data.certificates.find((c) => c.id === Number(btn.dataset.certId));
            if (cert) previewCertificateModal({ ...cert, student_name: s.full_name });
          });
        });
      },
    });
  }

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-title">${user.role === 'parent' ? 'الأبناء المسجلون' : user.role === 'student' ? 'ملفي القرآني' : 'الطلاب والمستويات'}</h2>
        <p class="section-desc">استعراض ملفات الطلاب ومقدار الحفظ والحضور والنقاط التحفيزية</p>
      </div>
      ${isTeacher ? `<button type="button" class="btn btn-primary" id="add-student-btn">${icons.plus} إضافة طالب</button>` : ''}
    </div>

    ${
      isTeacher
        ? `<div class="filter-bar">
            <input type="search" class="form-control search-input" id="st-search" placeholder="ابحث باسم الطالب أو ولي الأمر أو السورة..." />
            <select class="form-control" id="st-filter-center">
              <option value="">كل المراكز</option>
              ${centers.map((center) => `<option value="${center.id}" ${filterCenter === String(center.id) ? 'selected' : ''}>${escapeHtml(center.name)}</option>`).join('')}
            </select>
            <select class="form-control" id="st-filter-circle">
              <option value="">كل الحلقات</option>
              ${circles.map((c) => `<option value="${c.id}" data-center="${c.center_id || ''}" ${filterCircle === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
            </select>
            <select class="form-control" id="st-filter-level">
              <option value="">كل المستويات</option>
              <option value="مبتدئ">مبتدئ</option>
              <option value="متوسط">متوسط</option>
              <option value="متقدم">متقدم</option>
            </select>
          </div>`
        : ''
    }

    <div class="card" id="students-table-holder">
      <div class="empty-state">جاري التحميل...</div>
    </div>
  `;

  container.querySelector('#add-student-btn')?.addEventListener('click', () => openStudentForm());
  container.querySelector('#st-search')?.addEventListener('input', (e) => {
    searchQ = e.target.value;
    loadAndRenderTable();
  });
  const syncCircleFilter = () => {
    container.querySelectorAll('#st-filter-circle option[data-center]').forEach((option) => {
      option.hidden = Boolean(filterCenter) && option.dataset.center !== filterCenter;
    });
  };
  syncCircleFilter();
  container.querySelector('#st-filter-center')?.addEventListener('change', (e) => {
    filterCenter = e.target.value;
    const selected = container.querySelector('#st-filter-circle')?.selectedOptions[0];
    if (selected?.dataset.center && selected.dataset.center !== filterCenter) {
      filterCircle = '';
      container.querySelector('#st-filter-circle').value = '';
    }
    syncCircleFilter();
    loadAndRenderTable();
  });
  container.querySelector('#st-filter-circle')?.addEventListener('change', (e) => {
    filterCircle = e.target.value;
    loadAndRenderTable();
  });
  container.querySelector('#st-filter-level')?.addEventListener('change', (e) => {
    filterLevel = e.target.value;
    loadAndRenderTable();
  });

  await loadAndRenderTable();
}
