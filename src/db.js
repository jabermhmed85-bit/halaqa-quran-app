const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.HALAQA_DATA_DIR || path.join(__dirname, '..', 'data');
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

    CREATE TABLE IF NOT EXISTS centers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      location TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      description TEXT DEFAULT '',
      is_default INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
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
    CREATE TABLE IF NOT EXISTS notification_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 1,
      parent_enabled INTEGER NOT NULL DEFAULT 1,
      student_enabled INTEGER NOT NULL DEFAULT 0,
      teacher_enabled INTEGER NOT NULL DEFAULT 1,
      admin_enabled INTEGER NOT NULL DEFAULT 1,
      delivery_mode TEXT NOT NULL DEFAULT 'instant' CHECK(delivery_mode IN ('instant','daily')),
      send_from TEXT NOT NULL DEFAULT '07:00',
      send_to TEXT NOT NULL DEFAULT '22:00',
      daily_time TEXT NOT NULL DEFAULT '20:00',
      aggregation_minutes INTEGER NOT NULL DEFAULT 0,
      require_consent INTEGER NOT NULL DEFAULT 0,
      repeated_absence_threshold INTEGER NOT NULL DEFAULT 3,
      parent_categories TEXT NOT NULL DEFAULT 'attendance,recitation,review,exam,certificate,plan,activity,report,admin,general,followup',
      student_categories TEXT NOT NULL DEFAULT 'attendance,recitation,review,exam,certificate,plan,activity,report,admin,general,followup',
      teacher_categories TEXT NOT NULL DEFAULT 'attendance,recitation,review,exam,certificate,plan,activity,report,admin,general,followup',
      admin_categories TEXT NOT NULL DEFAULT 'attendance,recitation,review,exam,certificate,plan,activity,report,admin,general,followup',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS whatsapp_recipient_preferences (
      user_id INTEGER PRIMARY KEY,
      whatsapp_enabled INTEGER NOT NULL DEFAULT 1,
      consent_status TEXT NOT NULL DEFAULT 'unknown' CHECK(consent_status IN ('unknown','granted','denied')),
      enabled_categories TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS phone_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      phone TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS followup_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      idempotency_key TEXT NOT NULL UNIQUE,
      student_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      result_json TEXT NOT NULL DEFAULT '{}',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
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
  if (!userColumns.includes('phone_verified_at')) db.exec(`ALTER TABLE users ADD COLUMN phone_verified_at TEXT`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_phone_verifications_user_created
           ON phone_verifications(user_id, created_at DESC)`);
  // نظام إشعارات واتساب الذكي: أعمدة إضافية مع الحفاظ على السجلات القائمة.
  const deliverySql = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='whatsapp_deliveries'`).get()?.sql || '';
  if (!deliverySql.includes("'scheduled'")) {
    db.exec(`
      ALTER TABLE whatsapp_deliveries RENAME TO whatsapp_deliveries_old;
      CREATE TABLE whatsapp_deliveries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        recipient_phone TEXT NOT NULL DEFAULT '',
        notification_id INTEGER,
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL,
        provider_message_id TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'queued'
          CHECK(status IN ('queued','scheduled','sent','delivered','read','failed','skipped')),
        error_message TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
        FOREIGN KEY (notification_id) REFERENCES notifications(id) ON DELETE SET NULL
      );
      INSERT INTO whatsapp_deliveries
        (id,user_id,recipient_phone,notification_id,title,body,provider_message_id,status,error_message,created_at,updated_at)
      SELECT id,user_id,recipient_phone,notification_id,title,body,provider_message_id,status,error_message,created_at,updated_at
      FROM whatsapp_deliveries_old;
      DROP TABLE whatsapp_deliveries_old;
    `);
  }
  const deliveryColumns = db.prepare(`PRAGMA table_info(whatsapp_deliveries)`).all().map((c) => c.name);
  const addDeliveryColumn = (name, definition) => {
    if (!deliveryColumns.includes(name)) db.exec(`ALTER TABLE whatsapp_deliveries ADD COLUMN ${name} ${definition}`);
  };
  addDeliveryColumn('recipient_name', `TEXT DEFAULT ''`);
  addDeliveryColumn('recipient_role', `TEXT DEFAULT ''`);
  addDeliveryColumn('student_id', `INTEGER`);
  addDeliveryColumn('event_type', `TEXT DEFAULT ''`);
  addDeliveryColumn('category', `TEXT DEFAULT 'general'`);
  addDeliveryColumn('idempotency_key', `TEXT`);
  addDeliveryColumn('attempt_count', `INTEGER NOT NULL DEFAULT 0`);
  addDeliveryColumn('scheduled_for', `TEXT`);
  addDeliveryColumn('document_url', `TEXT DEFAULT ''`);
  addDeliveryColumn('is_correction', `INTEGER NOT NULL DEFAULT 0`);
  addDeliveryColumn('provider_error_code', `TEXT DEFAULT ''`);
  addDeliveryColumn('provider_error_subcode', `TEXT DEFAULT ''`);
  addDeliveryColumn('accepted_at', `TEXT`);
  addDeliveryColumn('delivered_at', `TEXT`);
  addDeliveryColumn('read_at', `TEXT`);
  addDeliveryColumn('failed_at', `TEXT`);
  addDeliveryColumn('last_attempt_at', `TEXT`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_deliveries_idempotency
           ON whatsapp_deliveries(idempotency_key) WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_whatsapp_deliveries_due
           ON whatsapp_deliveries(status, scheduled_for)`);

  // التخطيط الموحد والمنفذ: مجموعة واحدة تربط الحفظ والمراجعة والدروس
  // والأنشطة، بينما تبقى السجلات القديمة في جداولها دون نقل أو حذف.
  db.exec(`
    CREATE TABLE IF NOT EXISTS planning_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL DEFAULT '',
      student_id INTEGER,
      circle_id INTEGER,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE SET NULL,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    );
  `);
  const addColumn = (table, name, definition) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  };
  addColumn('plans', 'planning_group_id', 'INTEGER REFERENCES planning_groups(id) ON DELETE SET NULL');
  addColumn('schedule_plans', 'planning_group_id', 'INTEGER REFERENCES planning_groups(id) ON DELETE SET NULL');
  addColumn('schedule_plans', 'executed_at', 'TEXT');
  addColumn('schedule_plans', 'updated_at', `TEXT NOT NULL DEFAULT (datetime('now'))`);
  addColumn('notifications', 'dedupe_key', 'TEXT');
  addColumn('notifications', 'read_at', 'TEXT');
  db.exec(`
    UPDATE schedule_plans
       SET executed_at = COALESCE(executed_at, date || ' 00:00:00'),
           updated_at = COALESCE(updated_at, created_at)
     WHERE status = 'done';
    UPDATE schedule_plans SET updated_at = COALESCE(updated_at, created_at);
    UPDATE notifications SET read_at = COALESCE(read_at, created_at) WHERE is_read = 1;
    CREATE INDEX IF NOT EXISTS idx_planning_groups_student_circle
      ON planning_groups(student_id, circle_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_plans_planning_group ON plans(planning_group_id);
    CREATE INDEX IF NOT EXISTS idx_schedule_plans_planning_group
      ON schedule_plans(planning_group_id, kind, status, date);
    CREATE INDEX IF NOT EXISTS idx_schedule_plans_execution
      ON schedule_plans(status, kind, date DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_user_dedupe
      ON notifications(user_id, dedupe_key)
      WHERE dedupe_key IS NOT NULL AND dedupe_key <> '';
    CREATE INDEX IF NOT EXISTS idx_notifications_user_read_due
      ON notifications(user_id, is_read, send_at, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_whatsapp_deliveries_log_group
      ON whatsapp_deliveries(recipient_phone, event_type, status, created_at DESC);
  `);

  // الهيكل الإداري والمتابعة اليومية: إضافات غير مدمرة. البيانات القديمة
  // تُربط بمركز افتراضي واحد ولا تُنقل أو تُحذف، والتقرير لا يتغير.
  addColumn('circles', 'center_id', 'INTEGER REFERENCES centers(id) ON DELETE SET NULL');
  addColumn('students', 'center_id', 'INTEGER REFERENCES centers(id) ON DELETE SET NULL');
  addColumn('planning_groups', 'center_id', 'INTEGER REFERENCES centers(id) ON DELETE SET NULL');
  addColumn('schedule_plans', 'center_id', 'INTEGER REFERENCES centers(id) ON DELETE SET NULL');
  addColumn('schedule_plans', 'objectives', `TEXT DEFAULT ''`);
  addColumn('schedule_plans', 'details', `TEXT DEFAULT ''`);
  addColumn('schedule_plans', 'start_time', `TEXT DEFAULT ''`);
  addColumn('schedule_plans', 'end_time', `TEXT DEFAULT ''`);
  addColumn('attendance', 'reason', `TEXT DEFAULT ''`);
  addColumn('recitations', 'amount_text', `TEXT DEFAULT ''`);
  addColumn('recitations', 'juz_number', 'INTEGER');
  addColumn('recitations', 'position_text', `TEXT DEFAULT ''`);
  addColumn('recitations', 'daily_followup_id', 'INTEGER');
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily_followups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      circle_id INTEGER,
      center_id INTEGER,
      date TEXT NOT NULL,
      attendance_status TEXT CHECK(attendance_status IN ('present','absent','late','excused')),
      attendance_note TEXT DEFAULT '',
      absence_reason TEXT DEFAULT '',
      hifz_status TEXT CHECK(hifz_status IN ('done','not_done')),
      hifz_amount TEXT DEFAULT '',
      hifz_surah_number INTEGER,
      hifz_surah_name TEXT DEFAULT '',
      hifz_juz INTEGER,
      hifz_position TEXT DEFAULT '',
      hifz_ayah_from INTEGER,
      hifz_ayah_to INTEGER,
      hifz_grade TEXT CHECK(hifz_grade IN ('excellent','very_good','good','needs_review')),
      hifz_score INTEGER,
      hifz_recitation_id INTEGER,
      revision_status TEXT CHECK(revision_status IN ('done','not_done')),
      revision_amount TEXT DEFAULT '',
      revision_surah_number INTEGER,
      revision_surah_name TEXT DEFAULT '',
      revision_juz INTEGER,
      revision_position TEXT DEFAULT '',
      revision_ayah_from INTEGER,
      revision_ayah_to INTEGER,
      revision_grade TEXT CHECK(revision_grade IN ('excellent','very_good','good','needs_review')),
      revision_score INTEGER,
      revision_recitation_id INTEGER,
      notes TEXT DEFAULT '',
      points_awarded INTEGER NOT NULL DEFAULT 0,
      recorded_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(student_id, date),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE SET NULL,
      FOREIGN KEY (center_id) REFERENCES centers(id) ON DELETE SET NULL,
      FOREIGN KEY (hifz_recitation_id) REFERENCES recitations(id) ON DELETE SET NULL,
      FOREIGN KEY (revision_recitation_id) REFERENCES recitations(id) ON DELETE SET NULL,
      FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_centers_default ON centers(is_default, id);
    CREATE INDEX IF NOT EXISTS idx_circles_center ON circles(center_id, id);
    CREATE INDEX IF NOT EXISTS idx_students_center_circle ON students(center_id, circle_id, id);
    CREATE INDEX IF NOT EXISTS idx_planning_groups_center_circle
      ON planning_groups(center_id, circle_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_schedule_plans_center_circle
      ON schedule_plans(center_id, circle_id, kind, status, date);
    CREATE INDEX IF NOT EXISTS idx_daily_followups_circle_date
      ON daily_followups(circle_id, date DESC, student_id);
    CREATE INDEX IF NOT EXISTS idx_daily_followups_center_date
      ON daily_followups(center_id, date DESC);
    CREATE INDEX IF NOT EXISTS idx_daily_followups_student_date
      ON daily_followups(student_id, date DESC);
  `);
  // تدفق المتابعة طالبًا طالبًا: درس/نشاط اليوم يرتبطان بسجل المنفذ نفسه
  // (schedule_plans) دون إعادة إدخال، وتبقى الحقول اختيارية للسجلات القديمة.
  addColumn('daily_followups', 'performance_level', `TEXT DEFAULT ''`);
  addColumn('daily_followups', 'lesson_today', 'INTEGER');
  addColumn('daily_followups', 'activity_today', 'INTEGER');
  addColumn('daily_followups', 'lesson_title', `TEXT DEFAULT ''`);
  addColumn('daily_followups', 'activity_title', `TEXT DEFAULT ''`);
  addColumn('daily_followups', 'lesson_schedule_plan_id', 'INTEGER');
  addColumn('daily_followups', 'activity_schedule_plan_id', 'INTEGER');
  // ملف الطالب الموسع: كل الحقول اختيارية، والسجلات القديمة تبقى كما هي.
  addColumn('students', 'birth_date', 'TEXT');
  addColumn('students', 'residence', `TEXT DEFAULT ''`);
  addColumn('students', 'area', `TEXT DEFAULT ''`);
  addColumn('students', 'student_phone', `TEXT DEFAULT ''`);
  addColumn('students', 'school_name', `TEXT DEFAULT ''`);
  addColumn('students', 'school_grade', `TEXT DEFAULT ''`);
  addColumn('students', 'school_stage', `TEXT DEFAULT ''`);
  addColumn('students', 'guardian_relation', `TEXT DEFAULT ''`);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_daily_followups_stats
      ON daily_followups(center_id, circle_id, date, student_id);
    CREATE INDEX IF NOT EXISTS idx_schedule_plans_circle_date_kind
      ON schedule_plans(circle_id, date, kind, status);
  `);
  let defaultCenter = db.prepare(`SELECT * FROM centers ORDER BY is_default DESC, id ASC LIMIT 1`).get();
  if (!defaultCenter) {
    const hasLegacy = db.prepare(
      `SELECT (SELECT COUNT(*) FROM circles) + (SELECT COUNT(*) FROM students) AS cnt`
    ).get().cnt > 0;
    if (hasLegacy) {
      const teacher = db.prepare(`SELECT id FROM users WHERE role = 'teacher' ORDER BY id LIMIT 1`).get();
      const result = db.prepare(
        `INSERT INTO centers (name, location, description, is_default, created_by)
         VALUES (?, ?, ?, 1, ?)`
      ).run(
        'مركز الصحابة لتعليم القرآن الكريم',
        'عتق – الجول القبلي، شبوة',
        'المركز الافتراضي للبيانات الموجودة قبل إضافة إدارة المراكز',
        teacher?.id || null
      );
      defaultCenter = db.prepare(`SELECT * FROM centers WHERE id = ?`).get(Number(result.lastInsertRowid));
    }
  }
  if (defaultCenter) {
    db.prepare(`UPDATE centers SET is_default = CASE WHEN id = ? THEN 1 ELSE 0 END`).run(defaultCenter.id);
    db.prepare(`UPDATE circles SET center_id = ? WHERE center_id IS NULL`).run(defaultCenter.id);
    db.prepare(`
      UPDATE students
         SET center_id = COALESCE(
           (SELECT c.center_id FROM circles c WHERE c.id = students.circle_id),
           ?
         )
       WHERE center_id IS NULL
    `).run(defaultCenter.id);
    db.prepare(`
      UPDATE planning_groups
         SET center_id = COALESCE(
           (SELECT c.center_id FROM circles c WHERE c.id = planning_groups.circle_id),
           (SELECT s.center_id FROM students s WHERE s.id = planning_groups.student_id),
           ?
         )
       WHERE center_id IS NULL
    `).run(defaultCenter.id);
    db.prepare(`
      UPDATE schedule_plans
         SET center_id = COALESCE(
           (SELECT c.center_id FROM circles c WHERE c.id = schedule_plans.circle_id),
           (SELECT g.center_id FROM planning_groups g WHERE g.id = schedule_plans.planning_group_id),
           ?
         )
       WHERE center_id IS NULL
    `).run(defaultCenter.id);
  }
  // Backfill one daily summary per student/date from legacy attendance and
  // recitations. Original rows remain untouched and linked where possible.
  db.exec(`
    INSERT OR IGNORE INTO daily_followups (
      student_id, circle_id, center_id, date, attendance_status, attendance_note,
      absence_reason, recorded_by
    )
    SELECT a.student_id, a.circle_id,
           COALESCE(s.center_id, c.center_id), a.date, a.status, a.note,
           COALESCE(a.reason, ''), a.recorded_by
      FROM attendance a
      JOIN students s ON s.id = a.student_id
      LEFT JOIN circles c ON c.id = a.circle_id;
    INSERT OR IGNORE INTO daily_followups (
      student_id, circle_id, center_id, date, recorded_by
    )
    SELECT r.student_id, COALESCE(r.circle_id, s.circle_id),
           COALESCE(s.center_id, c.center_id), r.date, r.recorded_by
      FROM recitations r
      JOIN students s ON s.id = r.student_id
      LEFT JOIN circles c ON c.id = COALESCE(r.circle_id, s.circle_id)
     WHERE r.type IN ('hifz', 'revision_near', 'revision_far');
  `);
  const legacyRecitations = db.prepare(`
    SELECT r.* FROM recitations r
     WHERE r.type IN ('hifz', 'revision_near', 'revision_far')
       AND NOT EXISTS (
         SELECT 1 FROM daily_followups d
          WHERE d.hifz_recitation_id = r.id OR d.revision_recitation_id = r.id
       )
     ORDER BY r.date ASC, r.id ASC
  `).all();
  legacyRecitations.forEach((rec) => {
    const prefix = rec.type === 'hifz' ? 'hifz' : 'revision';
    db.prepare(`
      UPDATE daily_followups
         SET ${prefix}_status = 'done',
             ${prefix}_amount = COALESCE(NULLIF(${prefix}_amount, ''), ?),
             ${prefix}_surah_number = ?,
             ${prefix}_surah_name = ?,
             ${prefix}_juz = ?,
             ${prefix}_position = COALESCE(NULLIF(${prefix}_position, ''), ?),
             ${prefix}_ayah_from = ?,
             ${prefix}_ayah_to = ?,
             ${prefix}_grade = ?,
             ${prefix}_score = ?,
             ${prefix}_recitation_id = ?,
             notes = CASE WHEN notes = '' THEN ? ELSE notes END
       WHERE student_id = ? AND date = ?
    `).run(
      rec.amount_text || `${rec.surah_name} (${rec.ayah_from}-${rec.ayah_to})`,
      rec.surah_number, rec.surah_name, rec.juz_number,
      rec.position_text || `آية ${rec.ayah_to}`,
      rec.ayah_from, rec.ayah_to, rec.grade, rec.score, rec.id,
      rec.notes || '', rec.student_id, rec.date
    );
    db.prepare(`UPDATE recitations SET daily_followup_id = (
      SELECT id FROM daily_followups WHERE student_id = ? AND date = ?
    ) WHERE id = ?`).run(rec.student_id, rec.date, rec.id);
  });


  db.exec(`
    UPDATE daily_followups
       SET points_awarded =
         (CASE WHEN attendance_status = 'present' THEN 2 ELSE 0 END) +
         (CASE WHEN hifz_status = 'done' THEN
            CASE hifz_grade WHEN 'excellent' THEN 15 WHEN 'very_good' THEN 10
                            WHEN 'good' THEN 6 ELSE 2 END ELSE 0 END) +
         (CASE WHEN revision_status = 'done' THEN
            CASE revision_grade WHEN 'excellent' THEN 15 WHEN 'very_good' THEN 10
                                WHEN 'good' THEN 6 ELSE 2 END ELSE 0 END)
     WHERE points_awarded = 0;
  `);
  db.prepare(`INSERT OR IGNORE INTO notification_settings (id) VALUES (1)`).run();

}

initSchema();


module.exports = { db, DB_PATH };
