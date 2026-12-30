import { api } from '../api.js';
import { escapeHtml, ROLE_LABELS, showToast } from '../ui.js';

function passwordField(name, label, autocomplete) {
  return `
    <label class="form-group">
      <span class="form-label">${label}</span>
      <span class="password-field">
        <input class="form-control" type="password" name="${name}" autocomplete="${autocomplete}" required>
        <button type="button" class="btn btn-ghost btn-sm password-toggle" data-password-toggle="${name}" aria-label="إظهار أو إخفاء ${label}">إظهار</button>
      </span>
    </label>`;
}

export async function renderAccountView(container, ctx) {
  let account = (await api.get('/account')).account;
  let pendingPhone = account.pending_phone || '';

  function render(message = '', isError = false) {
    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">إعدادات الحساب</h2>
          <p class="section-desc">بياناتك الشخصية ورقم واتساب وكلمة المرور وصوت الإشعارات</p>
        </div>
        <span class="role-chip">${escapeHtml(ROLE_LABELS[account.role] || account.role)}</span>
      </div>
      ${message ? `<div class="account-message ${isError ? 'is-error' : ''}" role="status">${escapeHtml(message)}</div>` : ''}

      <div class="account-grid">
        <section class="card">
          <div class="card-header"><div><div class="card-title">البيانات الشخصية</div><div class="card-subtitle">لا يمكن تغيير الصلاحية من هنا</div></div></div>
          <form id="account-profile-form" class="form-grid account-form">
            <label class="form-group"><span class="form-label">الاسم</span>
              <input class="form-control" name="name" value="${escapeHtml(account.name)}" minlength="2" maxlength="120" required>
            </label>
            <label class="form-group"><span class="form-label">البريد الإلكتروني</span>
              <input class="form-control" type="email" name="email" value="${escapeHtml(account.email)}" dir="ltr" required>
            </label>
            <label class="form-group full"><span class="form-label">رابط الصورة الشخصية (اختياري)</span>
              <input class="form-control" type="url" name="avatar_url" value="${escapeHtml(account.avatar_url || '')}" dir="ltr" placeholder="https://">
            </label>
            ${passwordField('current_password', 'كلمة المرور الحالية للتأكيد', 'current-password')}
            <div class="form-group"><span class="form-label">الصلاحية</span>
              <input class="form-control" value="${escapeHtml(ROLE_LABELS[account.role] || account.role)}" disabled>
            </div>
            <div class="form-group full"><button class="btn btn-primary btn-block" type="submit">حفظ البيانات</button></div>
          </form>
        </section>

        <section class="card">
          <div class="card-header"><div><div class="card-title">رقم الهاتف وواتساب</div>
          <div class="card-subtitle">${account.phone_verified ? 'الرقم الحالي موثّق' : 'الرقم الحالي غير موثّق بعد'}</div></div></div>
          <p class="section-desc">الرقم المعتمد الآن: <strong dir="ltr">${escapeHtml(account.phone || 'غير مسجل')}</strong></p>
          <form id="account-phone-request-form" class="form-grid account-form">
            <label class="form-group full"><span class="form-label">رقم الهاتف الجديد بصيغة دولية</span>
              <input class="form-control" name="phone" inputmode="tel" dir="ltr" placeholder="9677XXXXXXXX" value="${escapeHtml(pendingPhone)}" required>
            </label>
            ${passwordField('current_password', 'كلمة المرور الحالية للتأكيد', 'current-password')}
            <div class="form-group full"><button class="btn btn-primary btn-block" type="submit">إرسال رمز التحقق عبر واتساب</button></div>
          </form>
          <form id="account-phone-verify-form" class="form-grid account-form" style="margin-top:16px;">
            <label class="form-group"><span class="form-label">رمز التحقق</span>
              <input class="form-control" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" dir="ltr" placeholder="123456" required>
            </label>
            <div class="form-group"><span class="form-label">الرقم بانتظار التحقق</span>
              <input class="form-control" name="pending_phone" dir="ltr" value="${escapeHtml(pendingPhone)}" readonly>
            </div>
            <div class="form-group full"><button class="btn btn-secondary btn-block" type="submit" ${pendingPhone ? '' : 'disabled'}>تأكيد الرقم وتحديث واتساب</button></div>
          </form>
          <p class="section-desc">لن يتغير رقم واتساب المرتبط بحسابك إلا بعد إدخال الرمز الصحيح المرسل إلى الرقم الجديد.</p>
        </section>

        <section class="card">
          <div class="card-header"><div><div class="card-title">تغيير كلمة المرور</div>
          <div class="card-subtitle">8 أحرف على الأقل، وتُحفظ مجزأة بطريقة آمنة</div></div></div>
          <form id="account-password-form" class="form-grid account-form">
            ${passwordField('current_password', 'كلمة المرور الحالية', 'current-password')}
            ${passwordField('new_password', 'كلمة المرور الجديدة', 'new-password')}
            ${passwordField('confirm_password', 'تأكيد كلمة المرور الجديدة', 'new-password')}
            <div class="form-group full"><button class="btn btn-primary btn-block" type="submit">حفظ كلمة المرور الجديدة</button></div>
          </form>
        </section>

        <section class="card">
          <div class="card-header"><div><div class="card-title">صوت إشعارات واتساب</div>
          <div class="card-subtitle">الصوت يتبع إعدادات واتساب في هاتفك</div></div></div>
          <p class="section-desc">تصل رسائل المنصة عبر واتساب، لذلك تُسمع بصوت إشعار واتساب المعتاد في هاتف المستلم. لا توجد أصوات أو تنبيهات صوتية داخلية في المنصة.</p>
          <h4>تغيير النغمة في أندرويد</h4>
          <ol class="account-steps">
            <li>افتح واتساب ثم الإعدادات.</li>
            <li>اختر «الإشعارات».</li>
            <li>اختر «نغمة الإشعارات» وحدد النغمة التي تريدها، وتأكد من تفعيل الصوت والاهتزاز.</li>
          </ol>
          <h4>تغيير النغمة في آيفون</h4>
          <ol class="account-steps">
            <li>افتح واتساب ثم الإعدادات.</li>
            <li>اختر «الإشعارات» ثم «الصوت».</li>
            <li>اختر النغمة، وتأكد من تفعيل إشعارات واتساب من إعدادات آيفون.</li>
          </ol>
          <p class="section-desc">إذا كان الهاتف صامتًا أو وضع عدم الإزعاج مفعّلًا أو إشعارات واتساب موقوفة، فلن يُسمع الصوت.</p>
        </section>
      </div>`;
    bind();
  }

  function bindPasswordToggles() {
    container.querySelectorAll('[data-password-toggle]').forEach((button) => {
      button.addEventListener('click', () => {
        const input = button.closest('form')?.querySelector(`[name="${button.dataset.passwordToggle}"]`);
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        button.textContent = show ? 'إخفاء' : 'إظهار';
        input.focus();
      });
    });
  }

  function bind() {
    bindPasswordToggles();
    container.querySelector('#account-profile-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      try {
        const result = await api.put('/account/profile', {
          name: form.get('name'),
          email: form.get('email'),
          avatar_url: form.get('avatar_url'),
          current_password: form.get('current_password'),
        });
        account = result.account;
        ctx.onUserUpdated?.(account);
        render('تم حفظ بيانات الحساب بنجاح');
        showToast('تم حفظ بيانات الحساب');
      } catch (error) { render(error.message, true); }
    });

    container.querySelector('#account-phone-request-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      try {
        const result = await api.post('/account/phone/request-verification', {
          phone: form.get('phone'),
          current_password: form.get('current_password'),
        });
        pendingPhone = result.phone;
        render(result.message);
        showToast('تم إرسال رمز التحقق عبر واتساب');
      } catch (error) { render(error.message, true); }
    });

    container.querySelector('#account-phone-verify-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      try {
        const result = await api.post('/account/phone/verify', {
          phone: pendingPhone,
          code: form.get('code'),
        });
        account = result.account;
        pendingPhone = '';
        ctx.onUserUpdated?.(account);
        render(result.message);
        showToast('تم تحديث رقم واتساب');
      } catch (error) { render(error.message, true); }
    });

    container.querySelector('#account-password-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const newPassword = String(form.get('new_password') || '');
      const confirmPassword = String(form.get('confirm_password') || '');
      if (newPassword !== confirmPassword) {
        render('كلمة المرور الجديدة وتأكيدها غير متطابقين', true);
        return;
      }
      try {
        const result = await api.put('/account/password', {
          current_password: form.get('current_password'),
          new_password: newPassword,
          confirm_password: confirmPassword,
        });
        render(result.message);
        showToast(result.message);
      } catch (error) { render(error.message, true); }
    });
  }

  render();
}
