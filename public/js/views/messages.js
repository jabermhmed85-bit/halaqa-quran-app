import { api } from '../api.js';
import { escapeHtml, formatDateAr, icons, showToast } from '../ui.js';

function statusLabel(status) {
  return {
    queued: 'قيد الإرسال',
    sent: 'تم الإرسال',
    delivered: 'تم التسليم',
    read: 'تمت القراءة',
    failed: 'فشل الإرسال',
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

  async function loadAll() {
    notifications = await api.get('/notifications');
    preferences = await api.get('/notification-preferences');
    const center = await api.get('/center-whatsapp');
    centerPhone = center.phone || '';
    apiConfigured = Boolean(center.api_configured);
    if (user.role === 'teacher') {
      deliveries = await api.get('/whatsapp-deliveries');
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
            ? `<a class="btn btn-primary" href="${url}" target="_blank" rel="noopener">فتح واتساب الإدارة</a>`
            : '<div class="empty-state"><h4>رقم واتساب الإدارة غير مضبوط بعد</h4><p>يمكن للإدارة إضافة الرقم من إعدادات التواصل أدناه.</p></div>'}
        </div>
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
        <div class="card-header"><div>سجل رسائل واتساب</div></div>
        ${deliveries.length ? `
          <div style="overflow-x:auto">
            <table class="table">
              <thead><tr><th>المستلم</th><th>الرقم</th><th>الرسالة</th><th>الحالة</th><th>التاريخ</th></tr></thead>
              <tbody>
                ${deliveries.map((item) => `
                  <tr>
                    <td>${escapeHtml(item.recipient_name || '—')}</td>
                    <td>${escapeHtml(item.recipient_phone)}</td>
                    <td><strong>${escapeHtml(item.title)}</strong><br>${escapeHtml(item.body)}</td>
                    <td><span class="badge ${item.status === 'failed' ? 'badge-warning' : item.status === 'delivered' || item.status === 'read' ? 'badge-success' : 'badge-info'}">${statusLabel(item.status)}</span>${item.error_message ? `<small>${escapeHtml(item.error_message)}</small>` : ''}</td>
                    <td>${escapeHtml(formatDateAr(item.created_at))}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : '<div class="empty-state"><h4>لا توجد رسائل واتساب بعد</h4></div>'}
      </div>
    `;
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
        ${user.role === 'teacher' ? `<button type="button" class="view-tab ${activeTab === 'deliveries' ? 'active' : ''}" data-tab="deliveries">سجل واتساب</button>` : ''}
      </div>
      ${activeTab === 'notifications' ? renderNotifications() : activeTab === 'service' ? renderService() : renderDeliveries()}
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
