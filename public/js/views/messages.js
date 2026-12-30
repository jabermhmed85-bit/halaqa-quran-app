import { api } from '../api.js';
import { escapeHtml, formatDateAr, icons, showToast } from '../ui.js';

function statusLabel(status) {
  return {
    queued: 'قيد الإرسال',
    sent: 'تم الإرسال',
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
  const { user, initialTab, updateBadges } = ctx;
  let activeTab = initialTab === 'service' ? 'service'
    : initialTab === 'deliveries' ? 'deliveries'
    : 'notifications';
  let notificationCategory = 'all';
  let notifications = [];
  let preferences = {};
  let centerPhone = '';
  let apiConfigured = false;
  let deliveries = [];
  let deliveryStats = [];
  let settings = null;
  let recipients = { users: [], guardians: [] };

  async function loadAll() {
    notifications = await api.get('/notifications');
    preferences = await api.get('/notification-preferences');
    const center = await api.get('/center-whatsapp');
    centerPhone = center.phone || '';
    apiConfigured = Boolean(center.api_configured);
    if (user.role === 'teacher') {
      const deliveryResult = await api.get('/whatsapp-deliveries');
      deliveries = deliveryResult.deliveries || deliveryResult;
      deliveryStats = deliveryResult.stats || [];
      settings = await api.get('/notification-settings');
      recipients = await api.get('/whatsapp-recipients');
    }
    updateBadges?.(
      notifications.filter((item) => !item.is_read).length,
      0
    );
  }

  function renderNotifications() {
    const catLabel = {
      attendance: ['حضور', 'badge-warning'],
      recitation: ['تسميع', 'badge-emerald'],
      review: ['مراجعة', 'badge-info'],
      exam: ['اختبار', 'badge-gold'],
      certificate: ['شهادة', 'badge-success'],
      plan: ['خطة', 'badge-neutral'],
      activity: ['درس ونشاط', 'badge-gold'],
      report: ['تقرير', 'badge-success'],
      admin: ['إداري', 'badge-neutral'],
      general: ['عام', 'badge-neutral'],
    };
    const filtered = notifications.filter((item) =>
      notificationCategory === 'all' || item.category === notificationCategory
    );
    return `
      ${user.role === 'teacher' ? `
        <div class="card" style="margin-bottom: 16px;">
          <div class="card-header"><div>إرسال إعلان عام</div></div>
          <form id="admin-announcement-form" class="form-grid">
            <label><span class="form-label">العنوان</span><input class="form-control" name="title" required maxlength="120"></label>
            <label><span class="form-label">النص</span><textarea class="form-control" name="body" rows="3" required maxlength="1000"></textarea></label>
            <label><span class="form-label">الفئة</span>
              <select class="form-control" name="audience">
                <option value="general">جميع المستخدمين</option>
                <option value="parent">جميع أولياء الأمور</option>
                <option value="circle_parents">أولياء أمر حلقة</option>
              </select>
            </label>
            <label id="announcement-circle-field" style="display:none"><span class="form-label">الحلقة</span><select class="form-control" name="circle_id" id="announcement-circle"></select></label>
            <label><span class="form-label">وقت الجدولة (اختياري)</span><input class="form-control" name="send_at" type="datetime-local"></label>
            <div><button class="btn btn-primary" type="submit">${icons.bell || '🔔'} إرسال الإعلان</button></div>
          </form>
        </div>
      ` : ''}
      <div class="card notification-center">
        <div class="notification-filter-row">
          ${[['all','الكل'],['attendance','الحضور'],['recitation','الحفظ'],['review','المراجعة'],['exam','الاختبارات'],['activity','الأنشطة'],['report','التقارير'],['admin','الإدارة']].map(([value,label]) =>
            `<button type="button" class="btn ${notificationCategory === value ? 'btn-primary' : 'btn-secondary'} btn-sm" data-notification-category="${value}">${label}</button>`
          ).join('')}
          ${notifications.some((item) => !item.is_read) ? '<button type="button" class="btn btn-ghost btn-sm" id="read-all-notifs">تحديد الكل كمقروء</button>' : ''}
        </div>
        ${filtered.length ? filtered.map((item) => {
          const [label, badge] = catLabel[item.category] || catLabel.general;
          return `
            <div class="notification-row ${item.is_read ? '' : 'unread-row'}">
              <div class="notification-row-main">
                <span class="badge ${badge}">${label}</span>
                <strong>${escapeHtml(item.title)}</strong>
                <p>${escapeHtml(item.body)}</p>
                <time>${escapeHtml(formatDateAr(item.created_at))}</time>
              </div>
              ${item.is_read ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-read-notification="${item.id}">تمت القراءة</button>`}
            </div>
          `;
        }).join('') : '<div class="empty-state"><h4>لا توجد إشعارات</h4></div>'}
      </div>
    `;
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
          <label><span class="form-label">رقم واتساب</span><input class="form-control" name="phone" value="${escapeHtml(preferences.phone || '')}" placeholder="9677XXXXXXXX"></label>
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

  function renderDeliveries() {
    if (user.role !== 'teacher') return '';
    return `
      <div class="card">
        <div class="card-header"><div>سجل إرسال رسائل واتساب</div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">${deliveryStats.map((item) => `<span class="badge badge-neutral">${statusLabel(item.status)}: ${item.count}</span>`).join('')}</div>
        ${deliveries.length ? `
          <div style="overflow-x:auto">
            <table class="table">
              <thead><tr><th>المستلم</th><th>الرقم</th><th>النوع</th><th>الرسالة</th><th>الحالة</th><th>التاريخ</th><th>إجراء</th></tr></thead>
              <tbody>
                ${deliveries.map((item) => `
                  <tr>
                    <td>${escapeHtml(item.recipient_name || '—')}</td>
                    <td dir="ltr">${escapeHtml(item.recipient_phone)}</td>
                    <td>${escapeHtml(item.event_type || item.category || 'عام')}${item.student_name ? `<br><small>${escapeHtml(item.student_name)}</small>` : ''}</td>
                    <td><strong>${escapeHtml(item.title)}</strong><br>${escapeHtml(item.body)}</td>
                    <td><span class="badge ${item.status === 'failed' ? 'badge-warning' : item.status === 'delivered' || item.status === 'read' ? 'badge-success' : 'badge-info'}">${statusLabel(item.status)}</span>${item.error_message ? `<small>${escapeHtml(item.error_message)}</small>` : ''}</td>
                    <td>${escapeHtml(formatDateAr(item.created_at))}</td>
                    <td>${item.status === 'failed' ? `<button type="button" class="btn btn-secondary btn-sm" data-retry-delivery="${item.id}">إعادة إرسال</button>` : ''}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : '<div class="empty-state"><h4>لا توجد رسائل واتساب بعد</h4></div>'}
      </div>
    `;
  }

  function renderSettings() {
    if (user.role !== 'teacher' || !settings) return '';
    const categories = [
      ['attendance','الحضور'],['followup','المتابعة'],['recitation','الحفظ'],['review','المراجعة'],
      ['exam','الاختبارات'],['plan','الخطط'],['activity','الأنشطة'],['report','التقارير'],
      ['certificate','الشهادات'],['admin','الإدارة'],['general','عام'],
    ];
    const roleCategories = (role, label) => `
      <fieldset style="border:1px solid var(--border);border-radius:12px;padding:12px;">
        <legend>${label}</legend>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          ${categories.map(([value, text]) => `
            <label><input type="checkbox" name="${role}_categories" value="${value}" ${String(settings[`${role}_categories`] || '').split(',').includes(value) ? 'checked' : ''}> ${text}</label>
          `).join('')}
        </div>
      </fieldset>`;
    const roleLabels = { teacher: 'معلم', parent: 'ولي أمر', student: 'طالب' };
    return `
      <div class="card">
        <div class="card-header"><div>إعدادات الإشعارات</div></div>
        <form id="notification-settings-form" class="form-grid">
          <label><input type="checkbox" name="enabled" ${settings.enabled ? 'checked' : ''}> تشغيل إشعارات واتساب</label>
          <label><input type="checkbox" name="parent_enabled" ${settings.parent_enabled ? 'checked' : ''}> إشعارات ولي الأمر</label>
          <label><input type="checkbox" name="student_enabled" ${settings.student_enabled ? 'checked' : ''}> إشعارات الطالب</label>
          <label><input type="checkbox" name="teacher_enabled" ${settings.teacher_enabled ? 'checked' : ''}> إشعارات المعلم</label>
          <label><input type="checkbox" name="admin_enabled" ${settings.admin_enabled ? 'checked' : ''}> إشعارات الإدارة</label>
          <label><input type="checkbox" name="require_consent" ${settings.require_consent ? 'checked' : ''}> اشتراط موافقة صريحة من المستلم</label>
          <label><span class="form-label">طريقة الإرسال</span>
            <select class="form-control" name="delivery_mode">
              <option value="instant" ${settings.delivery_mode === 'instant' ? 'selected' : ''}>فوري</option>
              <option value="daily" ${settings.delivery_mode === 'daily' ? 'selected' : ''}>ملخص يومي</option>
            </select>
          </label>
          <label><span class="form-label">بدء وقت الإرسال</span><input class="form-control" type="time" name="send_from" value="${escapeHtml(settings.send_from)}"></label>
          <label><span class="form-label">نهاية وقت الإرسال</span><input class="form-control" type="time" name="send_to" value="${escapeHtml(settings.send_to)}"></label>
          <label><span class="form-label">وقت الملخص اليومي</span><input class="form-control" type="time" name="daily_time" value="${escapeHtml(settings.daily_time)}"></label>
          <label><span class="form-label">تجميع الرسائل خلال (دقيقة)</span><input class="form-control" type="number" min="0" max="120" name="aggregation_minutes" value="${settings.aggregation_minutes}"></label>
          <label><span class="form-label">تنبيه الإدارة عند غياب متكرر</span><input class="form-control" type="number" min="2" max="30" name="repeated_absence_threshold" value="${settings.repeated_absence_threshold}"></label>
          ${roleCategories('parent', 'فئات ولي الأمر')}
          ${roleCategories('student', 'فئات الطالب')}
          ${roleCategories('teacher', 'فئات المعلم')}
          ${roleCategories('admin', 'فئات الإدارة')}
          <div><button class="btn btn-primary" type="submit">حفظ إعدادات الإشعارات</button></div>
        </form>
      </div>
      <div class="card" style="margin-top:16px;">
        <div class="card-header"><div>أرقام واتساب المستلمين وموافقتهم</div></div>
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
              <td>${escapeHtml(item.student_name)}</td>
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
          <h2 class="section-title">الإشعارات والتواصل</h2>
          <p class="section-desc">إشعارات الإدارة وخدمة العملاء عبر واتساب</p>
        </div>
      </div>
      <div class="view-tabs">
        <button type="button" class="view-tab ${activeTab === 'notifications' ? 'active' : ''}" data-tab="notifications">الإشعارات</button>
        <button type="button" class="view-tab ${activeTab === 'service' ? 'active' : ''}" data-tab="service">خدمة العملاء</button>
        ${user.role === 'teacher' ? `<button type="button" class="view-tab ${activeTab === 'settings' ? 'active' : ''}" data-tab="settings">إعدادات الإشعارات</button>` : ''}
        ${user.role === 'teacher' ? `<button type="button" class="view-tab ${activeTab === 'deliveries' ? 'active' : ''}" data-tab="deliveries">سجل الإرسال</button>` : ''}
      </div>
      ${activeTab === 'notifications' ? renderNotifications() : activeTab === 'service' ? renderService() : activeTab === 'settings' ? renderSettings() : renderDeliveries()}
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
    container.querySelectorAll('[data-notification-category]').forEach((button) => {
      button.addEventListener('click', () => {
        notificationCategory = button.dataset.notificationCategory;
        render();
      });
    });
    container.querySelector('#read-all-notifs')?.addEventListener('click', async () => {
      await api.post('/notifications/read-all');
      await loadAll();
      render();
    });
    container.querySelectorAll('[data-read-notification]').forEach((button) => {
      button.addEventListener('click', async () => {
        await api.post(`/notifications/${button.dataset.readNotification}/read`);
        await loadAll();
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
        await api.post('/notifications/send', {
          audience,
          circle_id: audience === 'circle_parents' ? form.get('circle_id') : undefined,
          title: form.get('title'),
          body: form.get('body'),
          category: 'admin',
          send_at: form.get('send_at') || undefined,
        });
        await loadAll();
        render();
        showToast('تم إرسال الإعلان بنجاح');
      } catch (error) {
        showToast(error.message, 'error');
      }
    });

    container.querySelector('#notification-settings-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const payload = {};
      ['enabled','parent_enabled','student_enabled','teacher_enabled','admin_enabled','require_consent']
        .forEach((name) => { payload[name] = form.has(name); });
      ['delivery_mode','send_from','send_to','daily_time'].forEach((name) => { payload[name] = form.get(name); });
      payload.aggregation_minutes = Number(form.get('aggregation_minutes') || 0);
      payload.repeated_absence_threshold = Number(form.get('repeated_absence_threshold') || 3);
      ['parent','student','teacher','admin'].forEach((role) => {
        payload[`${role}_categories`] = form.getAll(`${role}_categories`);
      });
      try {
        settings = await api.put('/notification-settings', payload);
        showToast('تم حفظ إعدادات الإشعارات');
        render();
      } catch (error) { showToast(error.message, 'error'); }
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
    const audienceSelect = container.querySelector('[name="audience"]');
    audienceSelect?.addEventListener('change', async (event) => {
      const circleField = container.querySelector('#announcement-circle-field');
      if (!circleField) return;
      circleField.style.display = event.target.value === 'circle_parents' ? 'block' : 'none';
      if (event.target.value === 'circle_parents') {
        const circles = await api.get('/circles');
        const select = container.querySelector('#announcement-circle');
        if (select) select.innerHTML = circles.map((circle) => `<option value="${circle.id}">${escapeHtml(circle.name)}</option>`).join('');
      }
    });
  }

  await loadAll();
  render();
}
