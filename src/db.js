const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'halaqa.db');
const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('teacher', 'student', 'parent')),
      phone TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS circles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'متوسط',
      teacher_id INTEGER NOT NULL,
      schedule_days TEXT DEFAULT 'الأحد، الثلاثاء، الخميس',
      schedule_time TEXT DEFAULT 'بعد العصر (4:00 - 5:30 م)',
      room TEXT DEFAULT 'القاعة الرئيسية',
      description TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (teacher_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      parent_id INTEGER,
      circle_id INTEGER,
      full_name TEXT NOT NULL,
      age INTEGER DEFAULT 12,
      level TEXT NOT NULL DEFAULT 'مبتدئ',
      guardian_name TEXT DEFAULT '',
      guardian_phone TEXT DEFAULT '',
      total_juz_memorized REAL DEFAULT 0,
      current_surah TEXT DEFAULT 'سورة النبأ',
      current_ayah INTEGER DEFAULT 1,
      points INTEGER DEFAULT 0,
      notes TEXT DEFAULT '',
      joined_at TEXT NOT NULL DEFAULT (date('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (parent_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      circle_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('present', 'absent', 'late', 'excused')),
      note TEXT DEFAULT '',
      recorded_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(student_id, date),
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS recitations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      circle_id INTEGER,
      date TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('hifz', 'revision_near', 'revision_far', 'tilawah')),
      surah_number INTEGER NOT NULL,
      surah_name TEXT NOT NULL,
      ayah_from INTEGER NOT NULL,
      ayah_to INTEGER NOT NULL,
      grade TEXT NOT NULL CHECK(grade IN ('excellent', 'very_good', 'good', 'needs_review')),
      score INTEGER NOT NULL DEFAULT 95,
      mistakes_count INTEGER NOT NULL DEFAULT 0,
      hesitations_count INTEGER NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      recorded_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE SET NULL,
      FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('hifz', 'revision', 'tilawah')),
      surah_from TEXT NOT NULL,
      surah_to TEXT NOT NULL,
      daily_target TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      progress_percent INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK(status IN ('active', 'completed', 'paused')) DEFAULT 'active',
      notes TEXT DEFAULT '',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS exams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      circle_id INTEGER,
      title TEXT NOT NULL,
      scope TEXT NOT NULL,
      exam_date TEXT NOT NULL,
      exam_time TEXT DEFAULT '4:30 م',
      max_score INTEGER NOT NULL DEFAULT 100,
      status TEXT NOT NULL CHECK(status IN ('scheduled', 'completed')) DEFAULT 'scheduled',
      notes TEXT DEFAULT '',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE SET NULL,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS exam_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      score REAL NOT NULL,
      grade TEXT NOT NULL,
      feedback TEXT DEFAULT '',
      recorded_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(exam_id, student_id),
      FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS certificates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      reason TEXT NOT NULL,
      surah_or_juz TEXT DEFAULT '',
      issued_date TEXT NOT NULL,
      issued_by INTEGER,
      teacher_name TEXT DEFAULT '',
      circle_name TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS monthly_reports (
      circle_id INTEGER NOT NULL,
      month TEXT NOT NULL,
      data TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (circle_id, month),
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id INTEGER NOT NULL,
      recipient_id INTEGER NOT NULL,
      student_id INTEGER,
      subject TEXT DEFAULT 'رسالة جديدة',
      body TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK(type IN ('direct', 'group')),
      title TEXT DEFAULT '',
      student_id INTEGER,
      circle_id INTEGER,
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE SET NULL,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS conversation_members (
      conversation_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      is_muted INTEGER NOT NULL DEFAULT 0,
      last_read_message_id INTEGER NOT NULL DEFAULT 0,
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (conversation_id, user_id),
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS conversation_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      sender_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      reply_to_id INTEGER,
      client_id TEXT UNIQUE,
      delivered_at TEXT,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (reply_to_id) REFERENCES conversation_messages(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS conversation_typing (
      conversation_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (conversation_id, user_id),
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notification_preferences (
      user_id INTEGER PRIMARY KEY,
      enabled_categories TEXT NOT NULL DEFAULT 'attendance,recitation,review,exam,certificate,message,plan,activity,report,admin,general',
      quiet_from TEXT DEFAULT '22:00',
      quiet_to TEXT DEFAULT '07:00',
      mobile_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notification_dispatches (
      user_id INTEGER NOT NULL,
      dedupe_key TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, dedupe_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS schedule_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK(kind IN ('lesson', 'activity')),
      circle_id INTEGER,
      title TEXT NOT NULL,
      date TEXT NOT NULL,
      place TEXT NOT NULL DEFAULT '',
      target_count INTEGER,
      participants_count INTEGER,
      status TEXT NOT NULL CHECK(status IN ('planned', 'done', 'postponed', 'cancelled')) DEFAULT 'planned',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS center_whatsapp_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      phone TEXT NOT NULL DEFAULT '',
      access_token_configured INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS whatsapp_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      recipient_phone TEXT NOT NULL,
      notification_id INTEGER,
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      provider_message_id TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'queued'
        CHECK(status IN ('queued', 'sent', 'delivered', 'read', 'failed')),
      error_message TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (notification_id) REFERENCES notifications(id) ON DELETE SET NULL
    );
  `);

  // أعمدة أضيفت لاحقاً: قواعد البيانات القائمة تحتفظ بسجلاتها كما هي.
  const columns = db.prepare(`PRAGMA table_info(exam_results)`).all().map((c) => c.name);
  ['hifz', 'tilawah', 'ahkam', 'discipline']
    .filter((name) => !columns.includes(name))
    .forEach((name) => db.exec(`ALTER TABLE exam_results ADD COLUMN ${name} REAL`));

  const notificationColumns = db.prepare(`PRAGMA table_info(notifications)`).all().map((c) => c.name);
  if (!notificationColumns.includes('send_at')) {
    db.exec(`ALTER TABLE notifications ADD COLUMN send_at TEXT NOT NULL DEFAULT (datetime('now'))`);
  }
  if (!notificationColumns.includes('source_type')) {
    db.exec(`ALTER TABLE notifications ADD COLUMN source_type TEXT DEFAULT ''`);
  }
  if (!notificationColumns.includes('source_id')) {
    db.exec(`ALTER TABLE notifications ADD COLUMN source_id INTEGER`);
  }

  const conversationMemberColumns = db.prepare(`PRAGMA table_info(conversation_members)`).all().map((c) => c.name);
  if (!conversationMemberColumns.includes('is_archived')) db.exec(`ALTER TABLE conversation_members ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0`);
  if (!conversationMemberColumns.includes('is_favorite')) db.exec(`ALTER TABLE conversation_members ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0`);
  if (!conversationMemberColumns.includes('scroll_message_id')) db.exec(`ALTER TABLE conversation_members ADD COLUMN scroll_message_id INTEGER NOT NULL DEFAULT 0`);
  if (!conversationMemberColumns.includes('role')) db.exec(`ALTER TABLE conversation_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member'`);

  const conversationColumns = db.prepare(`PRAGMA table_info(conversations)`).all().map((c) => c.name);
  if (!conversationColumns.includes('image_url')) db.exec(`ALTER TABLE conversations ADD COLUMN image_url TEXT DEFAULT ''`);
  if (!conversationColumns.includes('description')) db.exec(`ALTER TABLE conversations ADD COLUMN description TEXT DEFAULT ''`);
  if (!conversationColumns.includes('send_permission')) db.exec(`ALTER TABLE conversations ADD COLUMN send_permission TEXT NOT NULL DEFAULT 'all'`);

  const conversationMessageColumns = db.prepare(`PRAGMA table_info(conversation_messages)`).all().map((c) => c.name);
  if (!conversationMessageColumns.includes('deleted_at')) db.exec(`ALTER TABLE conversation_messages ADD COLUMN deleted_at TEXT`);
  if (!conversationMessageColumns.includes('deleted_by')) db.exec(`ALTER TABLE conversation_messages ADD COLUMN deleted_by INTEGER`);
  if (!conversationMessageColumns.includes('forwarded')) db.exec(`ALTER TABLE conversation_messages ADD COLUMN forwarded INTEGER NOT NULL DEFAULT 0`);
  if (!conversationMessageColumns.includes('is_pinned')) db.exec(`ALTER TABLE conversation_messages ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0`);

  const userColumns = db.prepare(`PRAGMA table_info(users)`).all().map((c) => c.name);
  if (!userColumns.includes('avatar_url')) db.exec(`ALTER TABLE users ADD COLUMN avatar_url TEXT DEFAULT ''`);
  if (!userColumns.includes('privacy_last_seen')) db.exec(`ALTER TABLE users ADD COLUMN privacy_last_seen TEXT NOT NULL DEFAULT 'contacts'`);
  if (!userColumns.includes('privacy_read_receipts')) db.exec(`ALTER TABLE users ADD COLUMN privacy_read_receipts INTEGER NOT NULL DEFAULT 1`);
  if (!userColumns.includes('privacy_who_can_chat')) db.exec(`ALTER TABLE users ADD COLUMN privacy_who_can_chat TEXT NOT NULL DEFAULT 'role'`);
  if (!userColumns.includes('privacy_group_invites')) db.exec(`ALTER TABLE users ADD COLUMN privacy_group_invites TEXT NOT NULL DEFAULT 'contacts'`);
  if (!userColumns.includes('blocked')) db.exec(`ALTER TABLE users ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0`);
}

function isCategoryEnabled(userId, category) {
  const pref = db
    .prepare(`SELECT enabled_categories FROM notification_preferences WHERE user_id = ?`)
    .get(userId);
  if (!pref) return true;
  return String(pref.enabled_categories)
    .split(',')
    .map((v) => v.trim())
    .includes(category);
}

function getDeferredSendAt(userId) {
  const pref = db
    .prepare(`SELECT quiet_from, quiet_to FROM notification_preferences WHERE user_id = ?`)
    .get(userId);
  if (!pref) return null;
  const now = new Date();
  const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const current = hhmm(now);
  const from = pref.quiet_from || '22:00';
  const to = pref.quiet_to || '07:00';
  const inQuiet = from <= to
    ? current >= from && current <= to
    : current >= from || current <= to;
  if (!inQuiet) return null;

  const [hours, minutes] = String(to).split(':').map(Number);
  const deferred = new Date(now);
  if (from > to && current >= from) deferred.setDate(deferred.getDate() + 1);
  else if (from <= to && current <= to) {
    // same quiet window
  }
  deferred.setHours(hours || 0, minutes || 0, 0, 0);
  return deferred.toISOString().replace('T', ' ').slice(0, 19);
}

function normalizeWhatsAppPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 8 ? digits : '';
}

async function sendWhatsAppMessage(deliveryId) {
  const delivery = db.prepare(`SELECT * FROM whatsapp_deliveries WHERE id = ?`).get(deliveryId);
  if (!delivery) return;

  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN || '';
  if (!phoneNumberId || !accessToken) {
    db.prepare(
      `UPDATE whatsapp_deliveries
       SET status = 'failed', error_message = 'لم يتم إعداد WhatsApp Business API', updated_at = datetime('now')
       WHERE id = ?`
    ).run(deliveryId);
    return;
  }

  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v22.0';
  try {
    const response = await fetch(
      `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: delivery.recipient_phone,
          type: 'text',
          text: {
            preview_url: false,
            body: delivery.title
              ? `${delivery.title}\n${delivery.body}`
              : delivery.body,
          },
        }),
      }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error?.message || `خطأ WhatsApp (${response.status})`);
    const providerMessageId = data.messages?.[0]?.id || '';
    db.prepare(
      `UPDATE whatsapp_deliveries
       SET status = 'sent', provider_message_id = ?, error_message = '', updated_at = datetime('now')
       WHERE id = ?`
    ).run(providerMessageId, deliveryId);
  } catch (error) {
    db.prepare(
      `UPDATE whatsapp_deliveries
       SET status = 'failed', error_message = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(String(error.message || 'تعذر إرسال الرسالة').slice(0, 500), deliveryId);
  }
}

function queueWhatsAppNotification(userId, notificationId, title, body) {
  const user = db.prepare(`SELECT phone FROM users WHERE id = ?`).get(userId);
  let phone = normalizeWhatsAppPhone(user?.phone);
  if (!phone) {
    const guardian = db
      .prepare(`SELECT guardian_phone FROM students WHERE parent_id = ? LIMIT 1`)
      .get(userId);
    phone = normalizeWhatsAppPhone(guardian?.guardian_phone);
  }
  if (!phone) return;

  const result = db.prepare(
    `INSERT INTO whatsapp_deliveries
       (user_id, recipient_phone, notification_id, title, body, status)
     VALUES (?, ?, ?, ?, ?, 'queued')`
  ).run(userId, phone, notificationId, title, body);
  sendWhatsAppMessage(Number(result.lastInsertRowid)).catch(() => {});
}

function createNotification(userId, title, body, category = 'general', options = {}) {
  if (!userId) return;
  if (!isCategoryEnabled(userId, category)) return;

  const dedupeKey = options.dedupeKey ? String(options.dedupeKey) : '';
  if (dedupeKey) {
    const exists = db
      .prepare(`SELECT 1 FROM notification_dispatches WHERE user_id = ? AND dedupe_key = ?`)
      .get(userId, dedupeKey);
    if (exists) return;
  }

  const sendAt = options.sendAt ? String(options.sendAt) : getDeferredSendAt(userId);
  const notification = db.prepare(
    `INSERT INTO notifications
       (user_id, title, body, category, send_at, source_type, source_id)
     VALUES (?, ?, ?, ?, COALESCE(?, datetime('now')), ?, ?)`
  ).run(
    userId,
    title,
    body,
    category,
    sendAt,
    options.sourceType || '',
    options.sourceId ? Number(options.sourceId) : null
  );

  if (dedupeKey) {
    db.prepare(
      `INSERT OR IGNORE INTO notification_dispatches (user_id, dedupe_key) VALUES (?, ?)`
    ).run(userId, dedupeKey);
  }
  if (!sendAt) {
    queueWhatsAppNotification(
      userId,
      Number(notification.lastInsertRowid),
      String(title),
      String(body)
    );
  }
}

initSchema();

setInterval(() => {
  db.prepare(
    `SELECT n.*
     FROM notifications n
     LEFT JOIN whatsapp_deliveries w ON w.notification_id = n.id
     WHERE n.send_at <= datetime('now')
       AND w.id IS NULL
       AND n.created_at >= datetime('now', '-24 hours')`
  ).all().forEach((notification) => {
    queueWhatsAppNotification(
      notification.user_id,
      notification.id,
      notification.title,
      notification.body
    );
  });
}, 60 * 1000);

module.exports = {
  db,
  DB_PATH,
  createNotification,
};
