const crypto = require('crypto');
const { db } = require('./db');

const ALL_CATEGORIES = [
  'attendance', 'recitation', 'review', 'exam', 'certificate', 'message',
  'plan', 'activity', 'report', 'admin', 'general', 'followup',
];

function normalizeWhatsAppPhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  const defaultCountryCode = String(process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || '967').replace(/\D/g, '');
  // Yemeni numbers are commonly saved locally as 7XXXXXXXX; Meta requires E.164 without '+'.
  if (defaultCountryCode && digits.startsWith(`${defaultCountryCode}0`)) {
    digits = `${defaultCountryCode}${digits.slice(defaultCountryCode.length + 1)}`;
  }
  if (defaultCountryCode && digits.length === 9 && digits.startsWith('7')) {
    digits = `${defaultCountryCode}${digits}`;
  } else if (defaultCountryCode && digits.length === 10 && digits.startsWith('07')) {
    digits = `${defaultCountryCode}${digits.slice(1)}`;
  }
  return digits.length >= 9 && digits.length <= 15 ? digits : '';
}

function parseCategories(value) {
  return String(value || '').split(',').map((v) => v.trim()).filter(Boolean);
}

function getNotificationSettings() {
  db.prepare(`INSERT OR IGNORE INTO notification_settings (id) VALUES (1)`).run();
  return db.prepare(`SELECT * FROM notification_settings WHERE id = 1`).get();
}

function updateNotificationSettings(input = {}) {
  const current = getNotificationSettings();
  const bool = (name) => (input[name] === undefined ? current[name] : input[name] ? 1 : 0);
  const time = (name, fallback) => (/^\d{2}:\d{2}$/.test(String(input[name] || '')) ? String(input[name]) : fallback);
  const categories = (name) => {
    if (input[name] === undefined) return current[name];
    const values = Array.isArray(input[name]) ? input[name] : parseCategories(input[name]);
    return values.filter((v) => ALL_CATEGORIES.includes(v)).join(',');
  };
  const next = {
    enabled: bool('enabled'),
    parent_enabled: bool('parent_enabled'),
    student_enabled: bool('student_enabled'),
    teacher_enabled: bool('teacher_enabled'),
    admin_enabled: bool('admin_enabled'),
    delivery_mode: ['instant', 'daily'].includes(input.delivery_mode) ? input.delivery_mode : current.delivery_mode,
    send_from: time('send_from', current.send_from),
    send_to: time('send_to', current.send_to),
    daily_time: time('daily_time', current.daily_time),
    aggregation_minutes: Math.min(120, Math.max(0, Number(input.aggregation_minutes ?? current.aggregation_minutes) || 0)),
    require_consent: bool('require_consent'),
    repeated_absence_threshold: Math.min(30, Math.max(2, Number(input.repeated_absence_threshold ?? current.repeated_absence_threshold) || 3)),
    parent_categories: categories('parent_categories'),
    student_categories: categories('student_categories'),
    teacher_categories: categories('teacher_categories'),
    admin_categories: categories('admin_categories'),
  };
  const columns = Object.keys(next);
  db.prepare(
    `UPDATE notification_settings SET ${columns.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = 1`
  ).run(...Object.values(next));
  return getNotificationSettings();
}

function hhmm(date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function sqliteDateTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function notificationTimeZone() {
  return process.env.WHATSAPP_TIME_ZONE || process.env.TZ || 'Asia/Aden';
}

// Convert an instant to a pseudo-Date carrying the configured local wall-clock
// fields. Railway runs in UTC; notification windows are Yemeni local times.
function zonedWallClock(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: notificationTimeZone(),
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).reduce((acc, part) => ({ ...acc, [part.type]: part.value }), {});
  return new Date(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour), Number(parts.minute), Number(parts.second)
  );
}

function atTime(date, time) {
  const [hours, minutes] = String(time || '20:00').split(':').map(Number);
  const result = new Date(date);
  result.setHours(hours || 0, minutes || 0, 0, 0);
  return result;
}

// Returns null when sending is allowed now, otherwise the next allowed Date.
function nextAllowedSendAt(settings, userId, instant = new Date(), forceDaily = false) {
  const now = zonedWallClock(instant);
  if (forceDaily || settings.delivery_mode === 'daily') {
    let target = atTime(now, settings.daily_time);
    if (target <= now) target.setDate(target.getDate() + 1);
    return target;
  }
  const windows = [[settings.send_from, settings.send_to]];
  if (userId) {
    const pref = db.prepare(`SELECT quiet_from, quiet_to FROM notification_preferences WHERE user_id = ?`).get(userId);
    if (pref?.quiet_from && pref?.quiet_to) {
      // Quiet 22:00-07:00 means allowed 07:00-22:00.
      windows.push([pref.quiet_to, pref.quiet_from]);
    }
  }
  let candidate = new Date(now);
  for (let guard = 0; guard < 8; guard += 1) {
    const current = hhmm(candidate);
    let moved = false;
    for (const [from, to] of windows) {
      if (!from || !to || from === to) continue;
      const inside = from < to ? current >= from && current < to : current >= from || current < to;
      if (!inside) {
        let target = atTime(candidate, from);
        if (target <= candidate) target.setDate(target.getDate() + 1);
        candidate = target;
        moved = true;
        break;
      }
    }
    if (!moved) return candidate.getTime() === now.getTime() ? null : candidate;
  }
  return candidate;
}

function isCategoryEnabled() { return true; }

function roleAllowsWhatsApp(settings, role, category) {
  if (!settings.enabled) return 'إشعارات واتساب موقوفة من الإعدادات';
  const roleKey = role === 'parent' ? 'parent' : role === 'student' ? 'student' : role === 'admin' ? 'admin' : 'teacher';
  if (!settings[`${roleKey}_enabled`]) return `إشعارات واتساب موقوفة لدور ${roleKey}`;
  const categories = parseCategories(settings[`${roleKey}_categories`]);
  if (categories.length && !categories.includes(category)) return `فئة ${category} غير مفعلة لهذا الدور`;
  return '';
}

function recipientPreference(userId) {
  if (!userId) return null;
  return db.prepare(`SELECT * FROM whatsapp_recipient_preferences WHERE user_id = ?`).get(userId) || null;
}

function resolveRecipient({ userId, phone, role, studentId }) {
  const user = userId ? db.prepare(`SELECT id, name, role, phone FROM users WHERE id = ?`).get(userId) : null;
  let resolvedPhone = normalizeWhatsAppPhone(phone || user?.phone);
  let recipientName = user?.name || '';
  if (!resolvedPhone && role === 'parent') {
    const guardian = studentId
      ? db.prepare(`SELECT guardian_name, guardian_phone FROM students WHERE id = ?`).get(studentId)
      : db.prepare(`SELECT guardian_name, guardian_phone FROM students WHERE parent_id = ? LIMIT 1`).get(userId);
    resolvedPhone = normalizeWhatsAppPhone(guardian?.guardian_phone);
    recipientName = recipientName || guardian?.guardian_name || '';
  }
  if (!recipientName && studentId && role === 'parent') {
    recipientName = db.prepare(`SELECT guardian_name FROM students WHERE id = ?`).get(studentId)?.guardian_name || '';
  }
  return { user, phone: resolvedPhone, name: recipientName, role: role || user?.role || '' };
}

function insertDelivery(fields) {
  const result = db.prepare(
    `INSERT OR IGNORE INTO whatsapp_deliveries
      (user_id, recipient_phone, notification_id, title, body, status, error_message,
       recipient_name, recipient_role, student_id, event_type, category,
       idempotency_key, scheduled_for, document_url, is_correction)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    fields.userId || null,
    fields.phone || '',
    fields.notificationId || null,
    fields.title || '',
    fields.body || '',
    fields.status || 'queued',
    fields.errorMessage || '',
    fields.recipientName || '',
    fields.role || '',
    fields.studentId || null,
    fields.eventType || fields.category || 'general',
    fields.category || 'general',
    fields.idempotencyKey || null,
    fields.scheduledFor || null,
    fields.documentUrl || '',
    fields.isCorrection ? 1 : 0
  );
  if (!result.changes && fields.idempotencyKey) {
    return db.prepare(`SELECT * FROM whatsapp_deliveries WHERE idempotency_key = ?`).get(fields.idempotencyKey);
  }
  return db.prepare(`SELECT * FROM whatsapp_deliveries WHERE id = ?`).get(Number(result.lastInsertRowid));
}

function queueWhatsAppDelivery(options = {}) {
  const settings = getNotificationSettings();
  const category = options.category || 'general';
  const recipient = resolveRecipient(options);
  const idempotencyKey = options.idempotencyKey ? String(options.idempotencyKey) : null;
  if (idempotencyKey) {
    const existing = db.prepare(`SELECT * FROM whatsapp_deliveries WHERE idempotency_key = ?`).get(idempotencyKey);
    if (existing) return { delivery: existing, duplicate: true };
  }

  // Direct-by-default: no role/category/time-window settings can delay or
  // suppress a notification. Only a recipient's own opt-out or a missing
  // phone number stops delivery.
  let skipReason = '';
  const pref = recipientPreference(options.userId);
  if (pref && !pref.whatsapp_enabled) skipReason = 'المستلم أوقف إشعارات واتساب';
  if (!skipReason && pref?.consent_status === 'denied') skipReason = 'المستلم لم يوافق على إشعارات واتساب';
  if (!skipReason && !recipient.phone) skipReason = 'لا يوجد رقم واتساب مسجل للمستلم';

  const now = options.now ? new Date(options.now) : new Date();
  const scheduledFor = options.scheduledFor ? new Date(options.scheduledFor) : null;

  const delivery = insertDelivery({
    ...options,
    phone: recipient.phone,
    recipientName: options.recipientName || recipient.name,
    role: recipient.role,
    category,
    idempotencyKey,
    status: skipReason ? 'skipped' : scheduledFor && scheduledFor > zonedWallClock(now) ? 'scheduled' : 'queued',
    errorMessage: skipReason,
    scheduledFor: scheduledFor ? sqliteDateTime(scheduledFor) : null,
  });

  if (delivery?.status === 'queued') {
    sendWhatsAppMessage(delivery.id).catch(() => {});
  }
  return { delivery, duplicate: false, skipped: Boolean(skipReason) };
}

function templateForCategory(category) {
  const key = `WHATSAPP_TEMPLATE_${String(category || '').toUpperCase()}`;
  return process.env[key] || process.env.WHATSAPP_TEMPLATE_NAME || '';
}

function whatsappProvider() {
  const configured = String(process.env.WHATSAPP_PROVIDER || '').trim().toLowerCase();
  if (['unlimited', 'unlimited-messaging', 'free'].includes(configured)) return 'unlimited';
  if (configured === 'meta') return 'meta';
  return process.env.UM_API_KEY ? 'unlimited' : 'meta';
}

function whatsappApiConfigured() {
  return whatsappProvider() === 'unlimited'
    ? Boolean(process.env.UM_API_KEY)
    : Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN);
}

async function sendViaUnlimitedMessaging({ recipient, text }) {
  const apiKey = process.env.UM_API_KEY || '';
  if (!apiKey) throw new Error('لم يتم إعداد مفتاح Unlimited Messaging المجاني');
  const baseUrl = String(process.env.UM_API_BASE_URL || 'https://api.unlimitedmessaging.app').replace(/\/$/, '');
  const payload = {
    recipient: `+${normalizeWhatsAppPhone(recipient)}`,
    // Free-plan WhatsApp text is limited to 1,600 characters including its footer.
    text: String(text || '').slice(0, 1500),
    priority: 'transactional',
  };
  if (process.env.UM_ACCOUNT_ID) payload.accountId = process.env.UM_ACCOUNT_ID;
  const response = await fetch(`${baseUrl}/message`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
      'x-um-agent': 'halaqa-quran-app',
      'x-um-language': 'javascript',
    },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data.message || data.error?.message || data.error || `خطأ Unlimited Messaging (${response.status})`;
    const error = new Error(String(message));
    error.providerCode = String(data.code || response.status);
    throw error;
  }
  const message = Array.isArray(data.messages) ? data.messages[0] : null;
  if (message?.status === 'FAILED' || data.status === 'FAILED') {
    const error = new Error(String(message?.error || data.error || 'فشل إرسال الرسالة عبر Unlimited Messaging'));
    error.providerCode = 'FAILED';
    throw error;
  }
  return { providerMessageId: message?.id || data.id || data.dispatchId || '' };
}

async function sendWhatsAppMessage(deliveryId) {
  const delivery = db.prepare(`SELECT * FROM whatsapp_deliveries WHERE id = ?`).get(deliveryId);
  if (!delivery || ['sent', 'delivered', 'read', 'skipped'].includes(delivery.status)) return delivery;

  if (process.env.WHATSAPP_DRY_RUN === '1') {
    db.prepare(
      `UPDATE whatsapp_deliveries
       SET status = 'sent', provider_message_id = ?, error_message = '', provider_error_code = '', provider_error_subcode = '',
           accepted_at = datetime('now'), last_attempt_at = datetime('now'),
           attempt_count = attempt_count + 1, updated_at = datetime('now')
       WHERE id = ?`
    ).run(`dry-run-${delivery.id}`, deliveryId);
    return db.prepare(`SELECT * FROM whatsapp_deliveries WHERE id = ?`).get(deliveryId);
  }

  if (whatsappProvider() === 'unlimited') {
    try {
      const text = [
        delivery.title,
        delivery.body,
        delivery.document_url ? `رابط التقرير: ${delivery.document_url}` : '',
      ].filter(Boolean).join('\n');
      const result = await sendViaUnlimitedMessaging({ recipient: delivery.recipient_phone, text });
      db.prepare(
        `UPDATE whatsapp_deliveries
         SET status = 'sent', provider_message_id = ?, error_message = '', provider_error_code = '', provider_error_subcode = '',
             accepted_at = datetime('now'), last_attempt_at = datetime('now'),
             attempt_count = attempt_count + 1, updated_at = datetime('now')
         WHERE id = ?`
      ).run(result.providerMessageId, deliveryId);
    } catch (error) {
      markDeliveryFailed(delivery, String(error.message || 'تعذر إرسال الرسالة').slice(0, 500), error.providerCode, error.providerSubcode);
    }
    return db.prepare(`SELECT * FROM whatsapp_deliveries WHERE id = ?`).get(deliveryId);
  }

  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN || '';
  if (!phoneNumberId || !accessToken) {
    markDeliveryFailed(delivery, 'لم يتم إعداد WhatsApp Business API');
    return db.prepare(`SELECT * FROM whatsapp_deliveries WHERE id = ?`).get(deliveryId);
  }

  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v22.0';
  const templateName = delivery.document_url ? '' : templateForCategory(delivery.category);
  let payload;
  if (delivery.document_url) {
    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: delivery.recipient_phone,
      type: 'document',
      document: {
        link: delivery.document_url,
        filename: 'تقرير-الحلقة.pdf',
        caption: delivery.title ? `${delivery.title}\n${delivery.body}` : delivery.body,
      },
    };
  } else if (templateName) {
    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: delivery.recipient_phone,
      type: 'template',
      template: {
        name: templateName,
        language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'ar' },
        components: [{
          type: 'body',
          parameters: [
            { type: 'text', text: String(delivery.title || 'إشعار من المنصة').slice(0, 500) },
            { type: 'text', text: String(delivery.body || '').slice(0, 900) },
          ],
        }],
      },
    };
  } else {
    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: delivery.recipient_phone,
      type: 'text',
      text: {
        preview_url: false,
        body: delivery.title ? `${delivery.title}\n${delivery.body}` : delivery.body,
      },
    };
  }

  try {
    const response = await fetch(
      `${process.env.WHATSAPP_API_BASE_URL || 'https://graph.facebook.com'}/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error?.message || `خطأ WhatsApp (${response.status})`);
      error.providerCode = data.error?.code ? String(data.error.code) : String(response.status);
      error.providerSubcode = data.error?.error_subcode ? String(data.error.error_subcode) : '';
      throw error;
    }
    db.prepare(
      `UPDATE whatsapp_deliveries
       SET status = 'sent', provider_message_id = ?, error_message = '', provider_error_code = '', provider_error_subcode = '',
           accepted_at = datetime('now'), last_attempt_at = datetime('now'),
           attempt_count = attempt_count + 1, updated_at = datetime('now')
       WHERE id = ?`
    ).run(data.messages?.[0]?.id || '', deliveryId);
  } catch (error) {
    markDeliveryFailed(delivery, String(error.message || 'تعذر إرسال الرسالة').slice(0, 500), error.providerCode, error.providerSubcode);
  }
  return db.prepare(`SELECT * FROM whatsapp_deliveries WHERE id = ?`).get(deliveryId);
}

async function sendWhatsAppVerificationCode(phone, code) {
  const recipient = normalizeWhatsAppPhone(phone);
  if (!recipient) throw new Error('رقم واتساب غير صحيح');
  if (process.env.WHATSAPP_DRY_RUN === '1') return { dryRun: true };
  if (whatsappProvider() === 'unlimited') {
    return sendViaUnlimitedMessaging({
      recipient,
      text: `رمز التحقق لتحديث رقم واتساب في منصة سجل متابعة الحلقة النموذجية هو: ${code}\nينتهي خلال 10 دقائق. لا تشارك الرمز مع أي شخص.`,
    });
  }
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN || '';
  if (!phoneNumberId || !accessToken) throw new Error('لم يتم إعداد WhatsApp Business API لإرسال رمز التحقق');
  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v22.0';
  const templateName = process.env.WHATSAPP_TEMPLATE_PHONE_VERIFICATION || '';
  const payload = templateName ? {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: recipient,
    type: 'template',
    template: {
      name: templateName,
      language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'ar' },
      components: [{ type: 'body', parameters: [{ type: 'text', text: String(code) }] }],
    },
  } : {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: recipient,
    type: 'text',
    text: {
      preview_url: false,
      body: `رمز التحقق لتحديث رقم واتساب في منصة سجل متابعة الحلقة النموذجية هو: ${code}\nينتهي خلال 10 دقائق. لا تشارك الرمز مع أي شخص.`,
    },
  };
  const response = await fetch(
    `${process.env.WHATSAPP_API_BASE_URL || 'https://graph.facebook.com'}/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${data.error?.message || 'تعذر إرسال رمز التحقق عبر واتساب'}${data.error?.code ? ` (رمز خطأ واتساب: ${data.error.code})` : ''}`);
  return { providerMessageId: data.messages?.[0]?.id || '' };
}


function markDeliveryFailed(delivery, message, providerCode = '', providerSubcode = '') {
  db.prepare(
    `UPDATE whatsapp_deliveries
     SET status = 'failed', error_message = ?, provider_error_code = ?, provider_error_subcode = ?,
         failed_at = datetime('now'), last_attempt_at = datetime('now'),
         attempt_count = attempt_count + 1, updated_at = datetime('now')
     WHERE id = ?`
  ).run(message, String(providerCode || ''), String(providerSubcode || ''), delivery.id);
  // Alert administration once per failed delivery, without alerting about admin alerts themselves.
  if (delivery.event_type !== 'delivery_failure') {
    notifyAdministration(
      'تعذر إرسال إشعار واتساب',
      `فشل إرسال إشعار «${delivery.title || delivery.event_type}» إلى ${delivery.recipient_name || delivery.recipient_phone}. السبب: ${message}`,
      { dedupeKey: `delivery-failure:${delivery.id}`, eventType: 'delivery_failure', skipWhatsApp: false }
    );
  }
}

function createNotification(userId, title, body, category = 'general', options = {}) {
  if (!userId) return null;
  if (!isCategoryEnabled(userId, category)) return null;

  // Every event gets a stable identity. Callers normally provide one; when
  // they do not, source + content prevents a retry/double-submit from
  // creating the same message again. A genuinely changed correction has a
  // different body (or explicit versioned key) and is still delivered.
  const explicitKey = options.dedupeKey || options.idempotencyKey;
  const dedupeKey = explicitKey
    ? String(explicitKey)
    : `auto:${hashPayload({
        category,
        title: String(title),
        body: String(body),
        sourceType: options.sourceType || options.eventType || '',
        sourceId: options.sourceId || null,
        studentId: options.studentId || null,
        sendAt: options.sendAt || null,
      }).slice(0, 40)}`;
  const dispatched = db.prepare(
    `SELECT 1 FROM notification_dispatches WHERE user_id = ? AND dedupe_key = ?`
  ).get(userId, dedupeKey);
  if (dispatched) return null;

  const user = db.prepare(`SELECT role FROM users WHERE id = ?`).get(userId);
  const role = options.role || user?.role || '';
  const now = options.now ? new Date(options.now) : new Date();
  const sendAt = options.sendAt ? new Date(options.sendAt) : null;

  // The unique (user_id, dedupe_key) index makes this atomic: concurrent
  // retries cannot both insert a notification or queue WhatsApp delivery.
  const notification = db.prepare(
    `INSERT OR IGNORE INTO notifications
       (user_id, title, body, category, send_at, source_type, source_id, dedupe_key)
     VALUES (?, ?, ?, ?, COALESCE(?, datetime('now')), ?, ?, ?)`
  ).run(
    userId,
    title,
    body,
    category,
    sendAt ? sqliteDateTime(sendAt) : null,
    options.sourceType || options.eventType || '',
    options.sourceId ? Number(options.sourceId) : null,
    dedupeKey
  );
  if (!notification.changes) return null;
  const notificationId = Number(notification.lastInsertRowid);
  db.prepare(
    `INSERT OR IGNORE INTO notification_dispatches (user_id, dedupe_key) VALUES (?, ?)`
  ).run(userId, dedupeKey);

  if (!options.skipWhatsApp) {
    queueWhatsAppDelivery({
      userId,
      role,
      studentId: options.studentId,
      notificationId,
      title: String(title),
      body: String(body),
      category,
      eventType: options.eventType || category,
      idempotencyKey: dedupeKey ? `wa:${userId}:${dedupeKey}` : options.whatsappIdempotencyKey,
      scheduledFor: sendAt,
      documentUrl: options.documentUrl,
      isCorrection: options.isCorrection,
      aggregate: options.aggregate,
      forceDaily: options.forceDaily,
      now,
    });
  }
  return notificationId;
}

function notifyAdministration(title, body, options = {}) {
  const settings = getNotificationSettings();
  const teachers = db.prepare(`SELECT id, name, phone FROM users WHERE role = 'teacher'`).all()
    .filter((teacher) => teacher.id !== options.excludeUserId);
  const ids = [];
  teachers.forEach((teacher) => {
    const id = createNotification(teacher.id, title, body, options.category || 'admin', {
      ...options,
      role: 'admin',
      eventType: options.eventType || 'admin',
      dedupeKey: options.dedupeKey ? `${options.dedupeKey}:teacher:${teacher.id}` : undefined,
    });
    if (id) ids.push(id);
  });
  const center = db.prepare(`SELECT phone FROM center_whatsapp_settings WHERE id = 1`).get();
  const adminPhone = normalizeWhatsAppPhone(process.env.WHATSAPP_ADMIN_PHONE || center?.phone);
  const alreadyCovered = teachers.some((teacher) => normalizeWhatsAppPhone(teacher.phone) === adminPhone);
  if (adminPhone && !alreadyCovered && !options.skipWhatsApp) {
    queueWhatsAppDelivery({
      phone: adminPhone,
      recipientName: 'إدارة المركز',
      role: 'admin',
      title,
      body,
      category: options.category || 'admin',
      eventType: options.eventType || 'admin',
      studentId: options.studentId,
      idempotencyKey: options.dedupeKey ? `wa:admin:${options.dedupeKey}` : undefined,
      isCorrection: options.isCorrection,
    });
  }
  return ids;
}

function notifyTeachers(title, body, options = {}) {
  const teachers = db.prepare(`SELECT id FROM users WHERE role = 'teacher'`).all()
    .filter((teacher) => teacher.id !== options.excludeUserId);
  return teachers.map((teacher) => createNotification(teacher.id, title, body, options.category || 'admin', {
    ...options,
    role: 'teacher',
    dedupeKey: options.dedupeKey ? `${options.dedupeKey}:teacher:${teacher.id}` : undefined,
  })).filter(Boolean);
}

function mergeScheduledDeliveries(rows) {
  const groups = new Map();
  rows.forEach((row) => {
    const key = [row.user_id || row.recipient_phone, row.student_id || ''].join(':');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  const ready = [];
  groups.forEach((group) => {
    if (group.length === 1) {
      ready.push(group[0]);
      return;
    }
    const first = group[0];
    const lines = group.map((row) => `• ${row.title}${row.body ? `\n${row.body}` : ''}`);
    const summary = insertDelivery({
      userId: first.user_id,
      phone: first.recipient_phone,
      recipientName: first.recipient_name,
      role: first.recipient_role,
      studentId: first.student_id,
      title: 'ملخص إشعارات الحلقة',
      body: lines.join('\n\n'),
      category: first.category,
      eventType: 'daily_summary',
      idempotencyKey: `summary:${group.map((row) => row.id).join('-')}`,
      status: 'queued',
    });
    group.forEach((row) => {
      db.prepare(
        `UPDATE whatsapp_deliveries SET status = 'skipped', error_message = 'دُمجت في ملخص واحد', updated_at = datetime('now') WHERE id = ?`
      ).run(row.id);
    });
    if (summary) ready.push(summary);
  });
  return ready;
}

async function processDueDeliveries(now = new Date()) {
  const rows = db.prepare(
    `SELECT * FROM whatsapp_deliveries
     WHERE status IN ('queued','scheduled')
       AND (scheduled_for IS NULL OR scheduled_for <= ?)
     ORDER BY COALESCE(scheduled_for, created_at), id`
  ).all(sqliteDateTime(zonedWallClock(now)));
  const ready = mergeScheduledDeliveries(rows);
  for (const delivery of ready) {
    // Sequential sending keeps ordering and avoids bursts against the Cloud API.
    await sendWhatsAppMessage(delivery.id);
  }
  return ready.length;
}

async function retryDelivery(id) {
  const delivery = db.prepare(`SELECT * FROM whatsapp_deliveries WHERE id = ?`).get(id);
  if (!delivery) return null;
  if (delivery.status !== 'failed') return delivery;
  db.prepare(
    `UPDATE whatsapp_deliveries
     SET status = 'queued', error_message = '', provider_error_code = '', provider_error_subcode = '', failed_at = NULL, scheduled_for = NULL, updated_at = datetime('now')
     WHERE id = ?`
  ).run(id);
  return sendWhatsAppMessage(id);
}

function handleInboundWhatsAppMessage(message) {
  const phone = normalizeWhatsAppPhone(message?.from);
  const text = String(message?.text?.body || '').trim().toLowerCase();
  if (!phone || !text) return false;
  const stop = ['stop', 'unsubscribe', 'إيقاف', 'ايقاف', 'أوقف', 'اوقف'].includes(text);
  const start = ['start', 'subscribe', 'تفعيل', 'فعّل', 'فعل'].includes(text);
  if (!stop && !start) return false;
  const users = db.prepare(`SELECT id, phone FROM users`).all()
    .filter((user) => normalizeWhatsAppPhone(user.phone) === phone);
  users.forEach((user) => {
    db.prepare(
      `INSERT INTO whatsapp_recipient_preferences (user_id, whatsapp_enabled, consent_status)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         whatsapp_enabled = excluded.whatsapp_enabled,
         consent_status = excluded.consent_status,
         updated_at = datetime('now')`
    ).run(user.id, start ? 1 : 0, start ? 'granted' : 'denied');
  });
  return users.length > 0;
}

function hashPayload(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// انقطاع التسميع/المراجعة يُحسب من أيام المتابعة الفعلية المسجلة التي كان
// الطالب فيها حاضرًا أو متأخرًا، من الأحدث إلى الأقدم، ويتوقف عند أول يوم
// أُنجز فيه المطلوب. الغياب والاستئذان لا يُحتسبان يوم انقطاع ولا يقطعان
// السلسلة، لأنهما ليسا فرصة تسميع/مراجعة داخل الحلقة.
function computeFollowupStreaks({ asOfDate, studentIds = null, centerId = null, circleId = null } = {}) {
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(String(asOfDate || ''))
    ? String(asOfDate)
    : sqliteDateTime(zonedWallClock()).slice(0, 10);
  const params = [asOf];
  let scope = '';
  if (Array.isArray(studentIds)) {
    if (!studentIds.length) return [];
    scope += ` AND s.id IN (${studentIds.map(() => '?').join(',')})`;
    params.push(...studentIds.map(Number));
  }
  if (centerId) { scope += ' AND s.center_id = ?'; params.push(Number(centerId)); }
  if (circleId) { scope += ' AND s.circle_id = ?'; params.push(Number(circleId)); }
  const rows = db.prepare(
    `SELECT d.student_id, d.date, d.hifz_status, d.revision_status,
            s.full_name, s.center_id, s.circle_id,
            c.name AS circle_name, c.teacher_id, cen.name AS center_name
       FROM daily_followups d
       JOIN students s ON s.id = d.student_id
       LEFT JOIN circles c ON c.id = d.circle_id
       LEFT JOIN centers cen ON cen.id = d.center_id
      WHERE d.date <= ? AND d.attendance_status IN ('present','late')${scope}
      ORDER BY d.student_id ASC, d.date DESC, d.id DESC`
  ).all(...params);
  const byStudent = new Map();
  rows.forEach((row) => {
    if (!byStudent.has(row.student_id)) byStudent.set(row.student_id, []);
    byStudent.get(row.student_id).push(row);
  });
  const alerts = [];
  byStudent.forEach((records) => {
    ['hifz', 'revision'].forEach((type) => {
      let days = 0;
      for (const record of records) {
        if (record[`${type}_status`] === 'done') break;
        days += 1;
      }
      if (!days) return;
      const latest = records[0];
      alerts.push({
        student_id: latest.student_id,
        student_name: latest.full_name,
        center_id: latest.center_id,
        center_name: latest.center_name || '',
        circle_id: latest.circle_id,
        circle_name: latest.circle_name || '',
        teacher_id: latest.teacher_id || null,
        type,
        type_label: type === 'hifz' ? 'التسميع' : 'المراجعة',
        days,
        latest_date: latest.date,
        as_of_date: asOf,
      });
    });
  });
  return alerts.sort((a, b) =>
    b.days - a.days || a.student_name.localeCompare(b.student_name, 'ar') ||
    a.type.localeCompare(b.type));
}

function runFollowupStreakAlerts(options = {}) {
  const alerts = computeFollowupStreaks(options);
  const created = [];
  alerts
    .filter((alert) => alert.days >= 1 && alert.days <= 3)
    .forEach((alert) => {
      const dayLabel = alert.days === 1 ? 'يوم واحد' : alert.days === 2 ? 'يومين' : 'ثلاثة أيام';
      const title = `تنبيه انقطاع ${alert.type_label}: ${alert.student_name}`;
      const body = `لم يُنجز الطالب ${alert.student_name} ${alert.type_label} لمدة ${dayLabel} متتالية ` +
        `من أيام المتابعة المسجلة (آخر سجل: ${alert.latest_date})` +
        `${alert.circle_name ? ` في حلقة ${alert.circle_name}` : ''}.`;
      // المفتاح مرتبط بآخر سجل وعدد الأيام، فلا يتكرر التنبيه عند إعادة
      // الفحص، ويظهر تنبيه جديد فقط عند بلوغ اليوم الثاني أو الثالث.
      const dedupeKey = `followup-streak:${alert.student_id}:${alert.type}:${alert.days}:${alert.latest_date}`;
      const teacherIds = alert.teacher_id
        ? [alert.teacher_id]
        : db.prepare(`SELECT id FROM users WHERE role = 'teacher'`).all().map((row) => row.id);
      teacherIds.forEach((teacherId) => {
        const id = createNotification(teacherId, title, body, 'followup', {
          role: 'teacher',
          eventType: 'followup_streak',
          studentId: alert.student_id,
          dedupeKey: `${dedupeKey}:teacher:${teacherId}`,
        });
        if (id) created.push({ ...alert, notification_id: id, teacher_id: teacherId });
      });
    });
  return { alerts, created };
}

let schedulerStarted = false;
let lastStreakSchedulerDate = '';
function startNotificationScheduler() {
  if (schedulerStarted || process.env.HALAQA_DISABLE_SCHEDULER === '1') return;
  schedulerStarted = true;
  const tick = () => {
    processDueDeliveries().catch(() => {});
    runDailyReminders().catch(() => {});
  };
  setTimeout(tick, 5000).unref?.();
  setInterval(tick, 60 * 1000).unref?.();
}

async function runDailyReminders(now = new Date()) {
  const streakDate = sqliteDateTime(zonedWallClock(now)).slice(0, 10);
  if (lastStreakSchedulerDate !== streakDate) {
    lastStreakSchedulerDate = streakDate;
    runFollowupStreakAlerts({ asOfDate: streakDate });
  }
  const iso = (date) => date.toISOString().slice(0, 10);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);

  db.prepare(`SELECT e.*, c.teacher_id, c.name AS circle_name FROM exams e LEFT JOIN circles c ON c.id = e.circle_id WHERE e.exam_date = ? AND e.status = 'scheduled'`)
    .all(iso(tomorrow))
    .forEach((exam) => {
      if (exam.teacher_id) {
        createNotification(exam.teacher_id, `تذكير: اختبار غداً — ${exam.title}`,
          `النطاق: ${exam.scope}، الموعد: ${exam.exam_date} ${exam.exam_time || ''}.`, 'exam',
          { role: 'teacher', eventType: 'exam_reminder', dedupeKey: `exam-reminder:${exam.id}:teacher` });
      }
    });

  db.prepare(`SELECT p.*, s.full_name, s.circle_id, c.teacher_id FROM plans p JOIN students s ON s.id = p.student_id LEFT JOIN circles c ON c.id = s.circle_id WHERE p.end_date = ? AND p.status = 'active'`)
    .all(iso(tomorrow))
    .forEach((plan) => {
      if (plan.teacher_id) {
        createNotification(plan.teacher_id, `تنتهي خطة ${plan.full_name} غداً`,
          `خطة «${plan.title}» تنتهي بتاريخ ${plan.end_date}، ونسبة الإنجاز ${plan.progress_percent}%.`, 'plan',
          { role: 'teacher', eventType: 'plan_reminder', studentId: plan.student_id, dedupeKey: `plan-reminder:${plan.id}:teacher` });
      }
    });

  if (now.getDate() >= 28) {
    const month = iso(now).slice(0, 7);
    db.prepare(
      `SELECT c.id, c.name, c.teacher_id FROM circles c
       LEFT JOIN monthly_reports r ON r.circle_id = c.id AND r.month = ?
       WHERE r.circle_id IS NULL`
    ).all(month).forEach((circle) => {
      if (circle.teacher_id) {
        createNotification(circle.teacher_id, `تذكير برفع تقرير ${month}`,
          `لم يُرفع التقرير الشهري لحلقة ${circle.name} بعد.`, 'report',
          { role: 'teacher', eventType: 'report_reminder', dedupeKey: `report-reminder:${circle.id}:${month}` });
      }
      notifyAdministration('تأخر رفع تقرير شهري',
        `لم يُرفع تقرير شهر ${month} لحلقة ${circle.name} بعد.`,
        { dedupeKey: `report-late:${circle.id}:${month}`, eventType: 'report_late', excludeUserId: circle.teacher_id });
    });
  }
}

module.exports = {
  ALL_CATEGORIES,
  normalizeWhatsAppPhone,
  getNotificationSettings,
  updateNotificationSettings,
  createNotification,
  queueWhatsAppDelivery,
  sendWhatsAppMessage,
  sendWhatsAppVerificationCode,
  processDueDeliveries,
  retryDelivery,
  notifyAdministration,
  notifyTeachers,
  handleInboundWhatsAppMessage,
  hashPayload,
  startNotificationScheduler,
  runDailyReminders,
  computeFollowupStreaks,
  runFollowupStreakAlerts,
  nextAllowedSendAt,
  zonedWallClock,
  notificationTimeZone,
  whatsappProvider,
  whatsappApiConfigured,
};
