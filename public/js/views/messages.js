import { api } from '../api.js';
import { escapeHtml, formatDateAr, icons, showToast, studentFullName } from '../ui.js';

function statusLabel(status) {
  return {
    queued: 'قيد الإرسال',
    sent: 'قبل واتساب الطلب',
    delivered: 'تم التسليم',
    read: 'تمت القراءة',
    failed: 'فشل الإرسال',
    scheduled: 'مجدولة',
    skipped: 'لم تُرسل',
  }[status] || status;
}

function whatsappUrl(phone, text = '') {
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  if (!cleanPhone) return '';
  return `https://wa.me/${cleanPhone}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

export async function renderMessagesView(container, ctx) {
  const { user, initialTab } = ctx;
  let activeTab = initialTab === 'deliveries' && user.role === 'teacher' ? 'deliveries'
    : initialTab === 'settings' && user.role === 'teacher' ? 'settings'
    : 'service';
  let preferences = {};
  let centerPhone = '';
  let apiConfigured = false;
  let deliveries = [];
  let deliveryStats = [];
  let recipients = { users: [], guardians: [] };
  let diagnostics = null;
  let deliveryScope = 'important';
  let deliveryStatus = '';
  let messageState = 'unread';
  let messageLog = [];

  async function loadAll() {
    preferences = await api.get('/notification-preferences');
    const center = await api.get('/center-whatsapp');
    centerPhone = center.phone || '';
    apiConfigured = Boolean(center.api_configured);
    if (user.role === 'teacher') {
      const query = new URLSearchParams({ scope: deliveryScope });
      if (deliveryStatus) query.set('status', deliveryStatus);
      const [deliveryResult, recipientResult, diagnosticResult, notifications] = await Promise.all([
        api.get(`/whatsapp-deliveries?${query}`),
        api.get('/whatsapp-recipients'),
        api.get('/whatsapp-diagnostics'),
        api.get(`/notifications?state=${messageState}${messageState === 'unread' ? '&important=1' : ''}`),
      ]);
      deliveries = deliveryResult.deliveries || deliveryResult;
      deliveryStats = deliveryResult.stats || [];
      recipients = recipientResult;
      diagnostics = diagnosticResult;
      messageLog = notifications;
    }
  }

  function renderAnnouncement() {
    return `${user.role === 'teacher' ? `
        <div class="card" style="margin-bottom: 16px;">
          <div class="card-header"><div>إرسال رسالة واتساب جماعية</div></div>
          <form id="admin-announcement-form" class="form-grid">
            <label><span class="form-label">العنوان</span><input class="form-control" name="title" required maxlength="120"></label>
            <label><span class="form-label">النص</span><textarea class="form-control" name="body" rows="3" required maxlength="1000"></textarea></label>
            <label><span class="form-label">الفئة</span>
              <select class="form-control" name="audience">
                <option value="general">الجميع</option>
                <option value="parents">أولياء الأمور</option>
                <option value="students">الطلاب</option>
                <option value="teachers">المعلمون / الإدارة</option>
                <option value="circle_parents">أولياء أمر حلقة</option>
                <option value="circle_students">طلاب حلقة</option>
              </select>
            </label>
            <label id="announcement-circle-field" style="display:none"><span class="form-label">الحلقة</span><select class="form-control" name="circle_id" id="announcement-circle"></select></label>
            <label><span class="form-label">وقت الجدولة (اختياري)</span><input class="form-control" name="send_at" type="datetime-local"></label>
            <div><button class="btn btn-primary" type="submit">إرسال عبر واتساب</button></div>
          </form>
        </div>
      ` : ''}`;
  }

  function renderService() {
    const url = whatsappUrl(
      centerPhone,
      `مرحباً، أحتاج المساعدة بخصوص المنصة.\nالاسم: ${user.name}\nالصفة: ${user.role === 'teacher' ? 'معلم' : user.role === 'parent' ? 'ولي أمر' : 'طالب'}`
    );
    return `
      <div class="card">
        <div class="card-header"><div>خدمة العملاء</div></div>
        <div style="display:grid; gap:16px; padding:8px 0;">
          <p class="section-desc">تواصل مباشرة مع إدارة المركز للاستفسارات والشكاوى وطلب المساعدة عبر واتساب.</p>
          ${centerPhone
            ? `<a class="btn btn-primary" href="${url}" target="_blank" rel="noopener">التواصل مع الإدارة عبر واتساب</a>`
            : '<div class="empty-state"><h4>رقم واتساب الإدارة غير مضبوط بعد</h4><p>يمكن للإدارة إضافة الرقم من إعدادات التواصل أدناه.</p></div>'}
        </div>
      </div>
      <div class="card" style="margin-top:16px;">
        <div class="card-header"><div>إشعارات واتساب الخاصة بي</div></div>
        <form id="my-whatsapp-preferences" class="form-grid">
          <label><span class="form-label">رقم واتساب المعتمد</span><input class="form-control" name="phone" value="${escapeHtml(preferences.phone || '')}" readonly></label>
          <p class="section-desc">لتغيير الرقم افتح «إعدادات الحساب» وأكمل التحقق من الرقم الجديد عبر واتساب.</p>
          <label><input type="checkbox" name="whatsapp_enabled" ${preferences.whatsapp_enabled !== false ? 'checked' : ''}> أوافق على استقبال إشعارات المنصة عبر واتساب</label>
          <div><button class="btn btn-primary" type="submit">حفظ تفضيلاتي</button></div>
        </form>
      </div>
      ${user.role === 'teacher' ? `
        <div class="card" style="margin-top:16px;">
          <div class="card-header"><div>إعدادات واتساب الإدارة</div></div>
          <form id="center-whatsapp-form" class="form-grid">
            <label><span class="form-label">رقم واتساب الإدارة</span><input class="form-control" name="phone" value="${escapeHtml(centerPhone)}" placeholder="9665XXXXXXXX" required></label>
            <div><button class="btn btn-primary" type="submit">حفظ رقم واتساب</button></div>
          </form>
          <p class="section-desc" style="margin-top:12px;">
            ${apiConfigured ? 'WhatsApp Business API جاهز للإرسال التلقائي.' : 'الإرسال التلقائي غير مفعل حتى إضافة مفاتيح WhatsApp Business API في متغيرات البيئة.'}
          </p>
        </div>
      ` : ''}
    `;
  }

  function renderMessageLog() {
    const labels = { unread: 'غير المقروءة', read: 'المقروءة', all: 'كل السجل' };
    return `
      <div class="message-log-toolbar">
        <div class="view-tabs compact-tabs">
          ${Object.entries(labels).map(([value, label]) =>
            `<button type="button" class="view-tab ${messageState === value ? 'active' : ''}" data-message-state="${value}">${label}</button>`).join('')}
        </div>
        ${messageState === 'unread' && messageLog.length
          ? '<button type="button" class="btn btn-secondary btn-sm" id="mark-all-read">تعليم الكل كمقروء</button>' : ''}
      </div>
      <p class="section-desc">تظهر الرسائل المهمة فقط في غير المقروءة، وتُجمع النسخ المكررة في رسالة واحدة. قراءتها تزيلها فورًا من غير المقروءة وتبقى في السجل.</p>
      ${messageLog.length ? `<div class="message-log-list">
        ${messageLog.map((item) => `
          <article class="message-log-item ${item.is_read ? 'is-read' : 'is-unread'}">
            <div>
              <div class="badge-row">
                <span class="badge ${item.is_read ? 'badge-neutral' : 'badge-warning'}">${item.is_read ? 'مقروءة' : 'غير مقروءة'}</span>
                ${item.duplicate_count > 1 ? `<span class="badge badge-info">مكررة ${item.duplicate_count} مرات — معروضة مرة واحدة</span>` : ''}
              </div>
              <strong>${escapeHtml(item.title)}</strong>
              <p>${escapeHtml(item.body)}</p>
              <small>${escapeHtml(formatDateAr(item.created_at))}${item.read_at ? ` • قُرئت ${escapeHtml(formatDateAr(item.read_at))}` : ''}</small>
            </div>
            ${item.is_read ? '' : `<button type="button" class="btn btn-primary btn-sm" data-mark-read="${item.id}">تعليم كمقروءة</button>`}
          </article>`).join('')}
      </div>` : `<div class="empty-state"><h4>${messageState === 'unread' ? 'لا توجد رسائل مهمة غير مقروءة' : 'لا توجد رسائل في هذا القسم'}</h4></div>`}
    `;
  }

  function renderDeliveries() {
    if (user.role !== 'teacher') return '';
    return `
      <div class="card technical-log-card">
        <div class="card-header">
          <div><h3 class="card-title">السجل التقني والرسائل</h3><p class="card-subtitle">المهم أولًا، والتكرارات مجمعة دون حذف السجل الأصلي</p></div>
        </div>
        ${diagnostics ? `<div class="account-message ${diagnostics.api_configured && !diagnostics.dry_run ? '' : 'is-error'}">
          حالة الربط: ${diagnostics.api_configured ? 'إرسال واتساب مضبوط' : 'إرسال واتساب غير مكتمل'}
          ${diagnostics.provider === 'unlimited' ? ' عبر المزود المجاني Unlimited Messaging' : ' عبر WhatsApp Business API'}.
          ${diagnostics.dry_run ? 'وضع التجربة الجافة مفعّل فلن تصل رسائل حقيقية. ' : ''}
          توقيت الإرسال: ${escapeHtml(diagnostics.time_zone || 'Asia/Aden')}.
          الإشعارات مباشرة عند الحفظ، ومنع التكرار مفعّل لكل حدث.
          <br>${escapeHtml(diagnostics.production_note || '')}
        </div>` : ''}

        <section class="technical-log-section">
          <h4>رسائل المنصة</h4>
          ${renderMessageLog()}
        </section>

        <section class="technical-log-section">
          <div class="technical-log-heading">
            <h4>سجل إرسال واتساب</h4>
            <div class="technical-log-filters">
              <select class="form-control" id="delivery-scope" aria-label="نطاق السجل">
                <option value="important" ${deliveryScope === 'important' ? 'selected' : ''}>المهم فقط</option>
                <option value="all" ${deliveryScope === 'all' ? 'selected' : ''}>كل السجل</option>
              </select>
              <select class="form-control" id="delivery-status" aria-label="حالة الإرسال">
                <option value="" ${deliveryStatus === '' ? 'selected' : ''}>كل الحالات</option>
                ${['failed', 'queued', 'scheduled', 'sent', 'delivered', 'read', 'skipped'].map((status) =>
                  `<option value="${status}" ${deliveryStatus === status ? 'selected' : ''}>${statusLabel(status)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="badge-row delivery-stats">${deliveryStats.map((item) =>
            `<span class="badge badge-neutral">${statusLabel(item.status)}: ${item.count}</span>`).join('')}</div>
          ${deliveries.length ? `
            <div class="table-wrap responsive-table-wrap">
              <table class="table responsive-table">
                <thead><tr><th>المستلم</th><th>النوع</th><th>الرسالة</th><th>الحالة</th><th>الخطأ</th><th>الأوقات</th><th>إجراء</th></tr></thead>
                <tbody>
                  ${deliveries.map((item) => `
                    <tr>
                      <td data-label="المستلم">${escapeHtml(item.recipient_name || '—')}<small dir="ltr">${escapeHtml(item.recipient_phone)}</small></td>
                      <td data-label="النوع">${escapeHtml(item.event_type || item.category || 'عام')}${item.student_name ? `<small>${studentFullName(item.student_name)}</small>` : ''}</td>
                      <td data-label="الرسالة"><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.body)}</p>
                        ${item.duplicate_count > 1 ? `<span class="badge badge-info">مكررة ${item.duplicate_count} مرات — معروضة مرة واحدة</span>` : ''}</td>
                      <td data-label="الحالة"><span class="badge ${item.status === 'failed' ? 'badge-warning' : item.status === 'delivered' || item.status === 'read' ? 'badge-success' : 'badge-info'}">${statusLabel(item.status)}</span></td>
                      <td data-label="الخطأ">${item.error_message ? escapeHtml(item.error_message) : '—'}${item.provider_error_code ? `<small>رمز الخطأ: ${escapeHtml(item.provider_error_code)}</small>` : ''}</td>
                      <td data-label="الأوقات"><small>أُنشئت: ${escapeHtml(formatDateAr(item.created_at))}${item.scheduled_for ? `<br>مجدولة: ${escapeHtml(formatDateAr(item.scheduled_for))}` : ''}${item.delivered_at ? `<br>التسليم: ${escapeHtml(formatDateAr(item.delivered_at))}` : ''}${item.failed_at ? `<br>الفشل: ${escapeHtml(formatDateAr(item.failed_at))}` : ''}<br>المحاولات: ${item.attempt_count || 0}</small></td>
                      <td data-label="إجراء">${item.status === 'failed' ? `<button type="button" class="btn btn-secondary btn-sm" data-retry-delivery="${item.id}">إعادة إرسال</button>` : ''}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : '<div class="empty-state"><h4>لا توجد رسائل مطابقة</h4></div>'}
        </section>
      </div>
    `;
  }

  function renderSettings() {
    if (user.role !== 'teacher') return '';
    const roleLabels = { teacher: 'معلم', parent: 'ولي أمر', student: 'طالب' };
    return `
      ${renderAnnouncement()}
      <div class="card">
        <div class="card-header"><div>أرقام واتساب</div></div>
        <p class="section-desc">الإشعارات تُرسل مباشرة عبر واتساب عند الحفظ لكل الأدوار، دون إعدادات إضافية.</p>
        <div style="overflow-x:auto"><table class="table">
          <thead><tr><th>الاسم</th><th>الدور</th><th>رقم واتساب</th><th>مفعّل</th><th>الموافقة</th><th>حفظ</th></tr></thead>
          <tbody>${recipients.users.map((item) => `
            <tr data-recipient-row="${item.id}">
              <td>${escapeHtml(item.name)}</td><td>${roleLabels[item.role] || item.role}</td>
              <td><input class="form-control" name="phone" value="${escapeHtml(item.phone || '')}" placeholder="9677XXXXXXXX"></td>
              <td><input type="checkbox" name="whatsapp_enabled" ${item.whatsapp_enabled ? 'checked' : ''}></td>
              <td><select class="form-control" name="consent_status">
                <option value="unknown" ${item.consent_status === 'unknown' ? 'selected' : ''}>غير مسجلة</option>
                <option value="granted" ${item.consent_status === 'granted' ? 'selected' : ''}>موافق</option>
                <option value="denied" ${item.consent_status === 'denied' ? 'selected' : ''}>رافض</option>
              </select></td>
              <td><button type="button" class="btn btn-secondary btn-sm" data-save-recipient="${item.id}">حفظ</button></td>
            </tr>`).join('')}</tbody>
        </table></div>
        <h4 style="margin-top:18px;">أولياء الأمور المرتبطون بالطلاب</h4>
        <div style="overflow-x:auto"><table class="table">
          <thead><tr><th>الطالب</th><th>ولي الأمر</th><th>رقم واتساب</th><th>حفظ</th></tr></thead>
          <tbody>${recipients.guardians.map((item) => `
            <tr data-guardian-row="${item.student_id}">
              <td>${studentFullName(item.student_name)}</td>
              <td><input class="form-control" name="guardian_name" value="${escapeHtml(item.guardian_name || '')}"></td>
              <td><input class="form-control" name="guardian_phone" value="${escapeHtml(item.guardian_phone || '')}" placeholder="9677XXXXXXXX"></td>
              <td><button type="button" class="btn btn-secondary btn-sm" data-save-guardian="${item.student_id}">حفظ</button></td>
            </tr>`).join('')}</tbody>
        </table></div>
      </div>`;
  }


  function render() {
    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">واتساب والتواصل</h2>
          <p class="section-desc">واتساب هو قناة الإشعارات والتواصل الوحيدة</p>
        </div>
      </div>
      <div class="view-tabs">
        <button type="button" class="view-tab ${activeTab === 'service' ? 'active' : ''}" data-tab="service">خدمة العملاء</button>
        ${user.role === 'teacher' ? `<button type="button" class="view-tab ${activeTab === 'settings' ? 'active' : ''}" data-tab="settings">أرقام واتساب</button>` : ''}
        ${user.role === 'teacher' ? `<button type="button" class="view-tab ${activeTab === 'deliveries' ? 'active' : ''}" data-tab="deliveries">السجل التقني</button>` : ''}
      </div>
      ${activeTab === 'service' ? renderService() : activeTab === 'settings' ? renderSettings() : renderDeliveries()}
    `;
    bind();
  }

  function bind() {
    container.querySelectorAll('[data-tab]').forEach((button) => {
      button.addEventListener('click', () => {
        activeTab = button.dataset.tab;
        render();
      });
    });
    container.querySelector('#center-whatsapp-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const phone = new FormData(event.currentTarget).get('phone');
      try {
        await api.put('/center-whatsapp', { phone });
        await loadAll();
        render();
        showToast('تم حفظ رقم واتساب الإدارة');
      } catch (error) {
        showToast(error.message, 'error');
      }
    });
    container.querySelector('#admin-announcement-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const audience = form.get('audience');
      try {
        const result = await api.post('/notifications/send', {
          audience,
          circle_id: ['circle_parents','circle_students'].includes(audience) ? form.get('circle_id') : undefined,
          title: form.get('title'),
          body: form.get('body'),
          category: 'admin',
          send_at: form.get('send_at') || undefined,
          idempotency_key: `broadcast:${audience}:${form.get('circle_id') || ''}:${form.get('send_at') || ''}:${String(form.get('title') || '').trim()}:${String(form.get('body') || '').trim()}`,
        });
        await loadAll();
        render();
        showToast(`تمت إضافة الرسالة إلى واتساب: ${result.queued || 0} مستلم، وتخطي ${result.skipped || 0}`);
      } catch (error) {
        showToast(error.message, 'error');
      }
    });

    container.querySelectorAll('[data-save-recipient]').forEach((button) => {
      button.addEventListener('click', async () => {
        const row = button.closest('[data-recipient-row]');
        try {
          await api.put(`/whatsapp-recipients/${button.dataset.saveRecipient}`, {
            phone: row.querySelector('[name="phone"]').value,
            whatsapp_enabled: row.querySelector('[name="whatsapp_enabled"]').checked,
            consent_status: row.querySelector('[name="consent_status"]').value,
          });
          showToast('تم حفظ بيانات المستلم');
        } catch (error) { showToast(error.message, 'error'); }
      });
    });
    container.querySelectorAll('[data-save-guardian]').forEach((button) => {
      button.addEventListener('click', async () => {
        const row = button.closest('[data-guardian-row]');
        try {
          await api.put(`/whatsapp-guardians/${button.dataset.saveGuardian}`, {
            guardian_name: row.querySelector('[name="guardian_name"]').value,
            guardian_phone: row.querySelector('[name="guardian_phone"]').value,
          });
          showToast('تم حفظ رقم ولي الأمر');
        } catch (error) { showToast(error.message, 'error'); }
      });
    });
    container.querySelectorAll('[data-retry-delivery]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await api.post(`/whatsapp-deliveries/${button.dataset.retryDelivery}/retry`);
          await loadAll();
          render();
          showToast('تمت إعادة محاولة الإرسال');
        } catch (error) { showToast(error.message, 'error'); }
      });
    });
    container.querySelector('#my-whatsapp-preferences')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const enabled = form.has('whatsapp_enabled');
      try {
        await api.put('/notification-preferences', {
          enabled_categories: preferences.enabled_categories,
          quiet_from: preferences.quiet_from,
          quiet_to: preferences.quiet_to,
          mobile_enabled: preferences.mobile_enabled,
          phone: form.get('phone'),
          whatsapp_enabled: enabled,
          consent_status: enabled ? 'granted' : 'denied',
        });
        await loadAll();
        render();
        showToast('تم حفظ تفضيلات واتساب');
      } catch (error) { showToast(error.message, 'error'); }
    });
    container.querySelectorAll('[data-message-state]').forEach((button) =>
      button.addEventListener('click', async () => {
        messageState = button.dataset.messageState;
        await loadAll();
        render();
      }));
    container.querySelectorAll('[data-mark-read]').forEach((button) =>
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await api.post(`/notifications/${button.dataset.markRead}/read`);
          messageLog = messageLog.filter((item) => item.id !== Number(button.dataset.markRead));
          render();
          showToast('أُزيلت من غير المقروءة وبقيت في السجل');
        } catch (error) { showToast(error.message, 'error'); button.disabled = false; }
      }));
    container.querySelector('#mark-all-read')?.addEventListener('click', async () => {
      try {
        await api.post('/notifications/read-all');
        messageLog = [];
        render();
        showToast('تم تعليم الرسائل كمقروءة');
      } catch (error) { showToast(error.message, 'error'); }
    });
    container.querySelector('#delivery-scope')?.addEventListener('change', async (event) => {
      deliveryScope = event.target.value;
      await loadAll();
      render();
    });
    container.querySelector('#delivery-status')?.addEventListener('change', async (event) => {
      deliveryStatus = event.target.value;
      await loadAll();
      render();
    });
    const audienceSelect = container.querySelector('[name="audience"]');
    audienceSelect?.addEventListener('change', async (event) => {
      const circleField = container.querySelector('#announcement-circle-field');
      if (!circleField) return;
      circleField.style.display = ['circle_parents','circle_students'].includes(event.target.value) ? 'block' : 'none';
      if (['circle_parents','circle_students'].includes(event.target.value)) {
        const circles = await api.get('/circles');
        const select = container.querySelector('#announcement-circle');
        if (select) select.innerHTML = circles.map((circle) => `<option value="${circle.id}">${escapeHtml(circle.name)}</option>`).join('');
      }
    });
  }

  await loadAll();
  render();
}
