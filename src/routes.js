const express = require('express');
const crypto = require('crypto');
const { db } = require('./db');
const {
  createNotification,
  getNotificationSettings,
  updateNotificationSettings,
  queueWhatsAppDelivery,
  retryDelivery,
  notifyAdministration,
  notifyTeachers,
  handleInboundWhatsAppMessage,
  hashPayload,
  normalizeWhatsAppPhone,
  sendWhatsAppVerificationCode,
  startNotificationScheduler,
  notificationTimeZone,
  whatsappProvider,
  whatsappApiConfigured,
} = require('./whatsapp-notifications');

startNotificationScheduler();
const {
  hashPassword,
  verifyPassword,
  createSession,
  deleteSession,
  requireAuth,
  requireRole,
} = require('./auth');

const router = express.Router();

// تم إلغاء المحادثات الداخلية؛ التواصُل يتم عبر واتساب فقط.
router.use(['/conversations', '/chat-profile', '/messages', '/contacts'], (_req, res) => {
  res.status(410).json({ error: 'نظام المحادثات الداخلية غير متاح. يرجى استخدام واتساب.' });
});

function getToday() {
  return new Date().toISOString().slice(0, 10);
}

// درجات الاختبار الأربع، كل منها من 100.
const EXAM_PARTS = ['hifz', 'tilawah', 'ahkam', 'discipline'];
const EXAM_TOTAL = EXAM_PARTS.length * 100;

function scoreToGradeLabel(score, maxScore = 100) {
  const pct = maxScore > 0 ? (score / maxScore) * 100 : 0;
  if (pct >= 90) return 'ممتاز';
  if (pct >= 80) return 'جيد جداً';
  if (pct >= 70) return 'جيد';
  if (pct >= 60) return 'مقبول';
  return 'يحتاج مراجعة';
}

function getAccessibleStudentIds(user) {
  if (user.role === 'teacher') {
    return db.prepare(`SELECT id FROM students`).all().map((r) => r.id);
  }
  if (user.role === 'student') {
    return db
      .prepare(`SELECT id FROM students WHERE user_id = ?`)
      .all(user.id)
      .map((r) => r.id);
  }
  if (user.role === 'parent') {
    return db
      .prepare(`SELECT id FROM students WHERE parent_id = ?`)
      .all(user.id)
      .map((r) => r.id);
  }
  return [];
}

function inClause(ids) {
  if (!ids.length) return { sql: '(-1)', params: [] };
  return { sql: `(${ids.map(() => '?').join(',')})`, params: ids };
}

function notifyStudentAndParent(studentId, title, body, category, options = {}) {
  const student = db
    .prepare(`SELECT full_name, user_id, parent_id FROM students WHERE id = ?`)
    .get(studentId);
  if (!student) return;
  if (student.user_id) {
    createNotification(student.user_id, title, body, category, {
      ...options,
      role: 'student',
      studentId,
      dedupeKey: options.dedupeKey ? `${options.dedupeKey}:student` : undefined,
    });
  }
  if (student.parent_id) {
    createNotification(student.parent_id, title, body, category, {
      ...options,
      role: 'parent',
      studentId,
      dedupeKey: options.dedupeKey ? `${options.dedupeKey}:parent` : undefined,
    });
  } else if (options.notifyGuardianWithoutAccount) {
    queueWhatsAppDelivery({
      role: 'parent',
      studentId,
      title,
      body,
      category,
      eventType: options.eventType || category,
      idempotencyKey: options.dedupeKey ? `wa:guardian:${studentId}:${options.dedupeKey}` : undefined,
      isCorrection: options.isCorrection,
      aggregate: options.aggregate,
      documentUrl: options.documentUrl,
    });
  }
}

function notifyStudent(studentId, title, body, category, options = {}) {
  const student = db
    .prepare(`SELECT full_name, user_id FROM students WHERE id = ?`)
    .get(studentId);
  if (student?.user_id) createNotification(student.user_id, title, body, category, { ...options, role: 'student', studentId });
}

function notifyParent(studentId, title, body, category, options = {}) {
  const student = db
    .prepare(`SELECT full_name, parent_id FROM students WHERE id = ?`)
    .get(studentId);
  if (student?.parent_id) {
    createNotification(student.parent_id, title, body, category, { ...options, role: 'parent', studentId });
  } else if (options.notifyGuardianWithoutAccount) {
    queueWhatsAppDelivery({
      role: 'parent', studentId, title, body, category,
      eventType: options.eventType || category,
      idempotencyKey: options.dedupeKey ? `wa:guardian:${studentId}:${options.dedupeKey}` : undefined,
      isCorrection: options.isCorrection,
      aggregate: options.aggregate,
      documentUrl: options.documentUrl,
    });
  }
}

const IMPORTANT_NOTIFICATION_CATEGORIES = [
  'attendance', 'followup', 'recitation', 'review', 'exam', 'certificate',
  'message', 'plan', 'activity', 'report', 'admin',
];

function notificationGroupKey(row) {
  return hashPayload({
    title: row.title,
    body: row.body,
    category: row.category,
    sourceType: row.source_type || '',
    sourceId: row.source_id || null,
  }).slice(0, 24);
}

// Historical duplicates stay in the database, but are presented once with a
// count. New duplicates are prevented by the unique dedupe key.
function groupNotifications(rows) {
  const groups = new Map();
  rows.forEach((row) => {
    const key = notificationGroupKey(row);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        ...row,
        group_key: key,
        duplicate_count: 1,
        duplicate_ids: [row.id],
        is_important: IMPORTANT_NOTIFICATION_CATEGORIES.includes(row.category),
      });
      return;
    }
    existing.duplicate_count += 1;
    existing.duplicate_ids.push(row.id);
    // A group is unread only while at least one copy is unread. Reading the
    // displayed item marks every historical copy read (see read endpoint).
    existing.is_read = existing.is_read && row.is_read ? 1 : 0;
    if (row.is_read && !existing.read_at) existing.read_at = row.read_at;
  });
  return [...groups.values()];
}

function unreadNotificationCount(userId) {
  const rows = db.prepare(
    `SELECT * FROM notifications
      WHERE user_id = ? AND is_read = 0 AND send_at <= datetime('now')
        AND category IN (${IMPORTANT_NOTIFICATION_CATEGORIES.map(() => '?').join(',')})
      ORDER BY created_at DESC, id DESC`
  ).all(userId, ...IMPORTANT_NOTIFICATION_CATEGORIES);
  return groupNotifications(rows).length;
}

// ==========================================
// AUTH ROUTES
// ==========================================

router.post('/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني وكلمة المرور' });
  }
  const user = db
    .prepare(`SELECT * FROM users WHERE LOWER(email) = LOWER(?)`)
    .get(String(email).trim());
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'البريد الإلكتروني أو كلمة المرور غير صحيحة' });
  }
  const { token, expiresAt } = createSession(user.id);
  return res.json({
    token,
    expiresAt,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      phone: user.phone,
    },
  });
});

router.post('/auth/register', (req, res) => {
  const { name, email, password, role, phone } = req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'يرجى تعبئة الاسم والبريد الإلكتروني وكلمة المرور' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' });
  }
  const validRole = ['teacher', 'student', 'parent'].includes(role) ? role : 'student';
  const cleanEmail = String(email).trim().toLowerCase();
  const exists = db.prepare(`SELECT id FROM users WHERE LOWER(email) = ?`).get(cleanEmail);
  if (exists) {
    return res.status(409).json({ error: 'هذا البريد الإلكتروني مسجل مسبقًا' });
  }
  const result = db
    .prepare(
      `INSERT INTO users (name, email, password_hash, role, phone) VALUES (?, ?, ?, ?, ?)`
    )
    .run(String(name).trim(), cleanEmail, hashPassword(password), validRole, phone || '');
  const userId = Number(result.lastInsertRowid);

  // If registering as a student, automatically create a student profile in the first circle if available
  if (validRole === 'student') {
    const firstCircle = db.prepare(`SELECT id FROM circles ORDER BY id ASC LIMIT 1`).get();
    db.prepare(
      `INSERT INTO students (user_id, circle_id, full_name, level, guardian_phone, current_surah, current_ayah, joined_at)
       VALUES (?, ?, ?, 'مبتدئ', ?, 'سورة الفاتحة', 1, ?)`
    ).run(userId, firstCircle ? firstCircle.id : null, String(name).trim(), phone || '', getToday());
  }

  createNotification(
    userId,
    'أهلاً بك في حلقة القرآن الكريم',
    'تم إنشاء حسابك بنجاح، نسأل الله لك التوفيق والبركة في رحلتك مع كتاب الله.',
    'general'
  );

  const { token, expiresAt } = createSession(userId);
  return res.status(201).json({
    token,
    expiresAt,
    user: { id: userId, name: String(name).trim(), email: cleanEmail, role: validRole, phone: phone || '' },
  });
});

router.post('/auth/logout', requireAuth, (req, res) => {
  deleteSession(req.token);
  res.json({ ok: true });
});

router.get('/auth/me', requireAuth, (req, res) => {
  const unreadNotifications = unreadNotificationCount(req.user.id);
  res.json({
    user: req.user,
    unreadNotifications,
    unreadMessages: 0,
  });
});


// ==========================================
// ACCOUNT SETTINGS (إعدادات الحساب)
// ==========================================

function accountView(userId) {
  const user = db.prepare(
    `SELECT id, name, email, role, phone, avatar_url, phone_verified_at, created_at
     FROM users WHERE id = ?`
  ).get(userId);
  if (!user) return null;
  const pending = db.prepare(
    `SELECT phone, expires_at FROM phone_verifications
     WHERE user_id = ? AND consumed_at IS NULL AND expires_at > datetime('now')
     ORDER BY id DESC LIMIT 1`
  ).get(userId);
  return {
    ...user,
    phone_verified: Boolean(user.phone && user.phone_verified_at),
    pending_phone: pending?.phone || '',
    pending_phone_expires_at: pending?.expires_at || null,
  };
}

function rejectAccountPrivilegeFields(body, res) {
  const forbidden = ['id', 'user_id', 'role', 'password_hash', 'blocked'];
  if (forbidden.some((field) => Object.prototype.hasOwnProperty.call(body || {}, field))) {
    res.status(403).json({ error: 'لا يمكنك تغيير صلاحيات الحساب أو بيانات مستخدم آخر من إعدادات الحساب' });
    return true;
  }
  return false;
}

function requireCurrentPassword(userId, password, res) {
  const user = db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(userId);
  if (!password || !user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة' });
    return false;
  }
  return true;
}

router.get('/account', requireAuth, (req, res) => {
  const account = accountView(req.user.id);
  if (!account) return res.status(404).json({ error: 'الحساب غير موجود' });
  res.json({ account });
});

router.put('/account/profile', requireAuth, (req, res) => {
  if (rejectAccountPrivilegeFields(req.body, res)) return;
  if (!requireCurrentPassword(req.user.id, req.body?.current_password, res)) return;
  const current = accountView(req.user.id);
  const name = req.body?.name === undefined ? current.name : String(req.body.name).trim();
  const email = req.body?.email === undefined ? current.email : String(req.body.email).trim().toLowerCase();
  const avatarUrl = req.body?.avatar_url === undefined ? current.avatar_url || '' : String(req.body.avatar_url).trim();
  if (name.length < 2 || name.length > 120) {
    return res.status(400).json({ error: 'يرجى إدخال اسم صحيح بين حرفين و120 حرفًا' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح' });
  }
  if (avatarUrl && (!/^https?:\/\//i.test(avatarUrl) || avatarUrl.length > 1000)) {
    return res.status(400).json({ error: 'رابط الصورة الشخصية غير صحيح' });
  }
  const duplicate = db.prepare(`SELECT id FROM users WHERE LOWER(email) = ? AND id <> ?`).get(email, req.user.id);
  if (duplicate) return res.status(409).json({ error: 'هذا البريد الإلكتروني مستخدم في حساب آخر' });
  db.exec('BEGIN');
  try {
    db.prepare(`UPDATE users SET name = ?, email = ?, avatar_url = ? WHERE id = ?`)
      .run(name, email, avatarUrl, req.user.id);
    // Keep linked display names consistent without touching roles or other accounts.
    db.prepare(`UPDATE students SET full_name = ? WHERE user_id = ?`).run(name, req.user.id);
    db.prepare(`UPDATE students SET guardian_name = ? WHERE parent_id = ?`).run(name, req.user.id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  res.json({ ok: true, account: accountView(req.user.id) });
});

function verificationCodeHash(userId, phone, code) {
  return crypto.createHash('sha256').update(`${userId}:${phone}:${code}`).digest('hex');
}

router.post('/account/phone/request-verification', requireAuth, async (req, res) => {
  if (rejectAccountPrivilegeFields(req.body, res)) return;
  if (!requireCurrentPassword(req.user.id, req.body?.current_password, res)) return;
  const phone = normalizeWhatsAppPhone(req.body?.phone);
  if (!phone || phone.length < 9 || phone.length > 15) {
    return res.status(400).json({ error: 'يرجى إدخال رقم هاتف صحيح بصيغة دولية، مثال: 9677XXXXXXXX' });
  }
  const current = accountView(req.user.id);
  if (normalizeWhatsAppPhone(current.phone) === phone && current.phone_verified) {
    return res.status(400).json({ error: 'هذا هو رقم واتساب المعتمد الحالي في حسابك' });
  }
  const duplicate = db.prepare(`SELECT id FROM users WHERE id <> ?`).all(req.user.id)
    .some((row) => normalizeWhatsAppPhone(db.prepare(`SELECT phone FROM users WHERE id = ?`).get(row.id)?.phone) === phone);
  if (duplicate) return res.status(409).json({ error: 'هذا الرقم مرتبط بحساب آخر، تواصل مع الإدارة إذا كان الرقم لك' });

  const recent = db.prepare(
    `SELECT created_at FROM phone_verifications
     WHERE user_id = ? ORDER BY id DESC LIMIT 1`
  ).get(req.user.id);
  if (recent && Date.now() - new Date(`${recent.created_at.replace(' ', 'T')}Z`).getTime() < 60 * 1000) {
    return res.status(429).json({ error: 'انتظر دقيقة قبل طلب رمز تحقق جديد' });
  }
  const hourly = db.prepare(
    `SELECT COUNT(*) AS cnt FROM phone_verifications
     WHERE user_id = ? AND created_at > datetime('now', '-1 hour')`
  ).get(req.user.id).cnt;
  if (hourly >= 3) {
    return res.status(429).json({ error: 'تم تجاوز حد طلبات رمز التحقق لهذه الساعة، حاول لاحقًا' });
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  db.prepare(`UPDATE phone_verifications SET consumed_at = datetime('now') WHERE user_id = ? AND consumed_at IS NULL`)
    .run(req.user.id);
  const inserted = db.prepare(
    `INSERT INTO phone_verifications (user_id, phone, code_hash, expires_at) VALUES (?, ?, ?, ?)`
  ).run(req.user.id, phone, verificationCodeHash(req.user.id, phone, code), expiresAt);
  try {
    await sendWhatsAppVerificationCode(phone, code);
  } catch (error) {
    db.prepare(`UPDATE phone_verifications SET consumed_at = datetime('now') WHERE id = ?`)
      .run(Number(inserted.lastInsertRowid));
    return res.status(503).json({ error: error.message || 'تعذر إرسال رمز التحقق عبر واتساب' });
  }
  const payload = {
    ok: true,
    phone,
    expires_at: expiresAt,
    message: 'أرسلنا رمز تحقق إلى الرقم الجديد عبر واتساب. لن يتغير رقم حسابك حتى تدخل الرمز الصحيح.',
  };
  // Test-only escape hatch: both flags are required and it is never set in production.
  if (process.env.WHATSAPP_DRY_RUN === '1' && process.env.ACCOUNT_PHONE_VERIFICATION_DEBUG_CODE === '1') {
    payload.debug_code = code;
  }
  res.status(202).json(payload);
});

router.post('/account/phone/verify', requireAuth, (req, res) => {
  if (rejectAccountPrivilegeFields(req.body, res)) return;
  const phone = normalizeWhatsAppPhone(req.body?.phone);
  const code = String(req.body?.code || '').trim();
  if (!phone || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: 'يرجى إدخال الرقم ورمز التحقق المكوّن من 6 أرقام' });
  }
  const verification = db.prepare(
    `SELECT * FROM phone_verifications
     WHERE user_id = ? AND phone = ? AND consumed_at IS NULL
     ORDER BY id DESC LIMIT 1`
  ).get(req.user.id, phone);
  if (!verification) return res.status(400).json({ error: 'لا يوجد طلب تحقق لهذا الرقم، اطلب رمزًا جديدًا' });
  if (new Date(`${verification.expires_at.replace(' ', 'T')}Z`).getTime() <= Date.now()) {
    db.prepare(`UPDATE phone_verifications SET consumed_at = datetime('now') WHERE id = ?`).run(verification.id);
    return res.status(400).json({ error: 'انتهت صلاحية رمز التحقق، اطلب رمزًا جديدًا' });
  }
  if (verification.attempts >= 5) {
    db.prepare(`UPDATE phone_verifications SET consumed_at = datetime('now') WHERE id = ?`).run(verification.id);
    return res.status(429).json({ error: 'تم تجاوز عدد محاولات التحقق، اطلب رمزًا جديدًا' });
  }
  const expected = Buffer.from(verification.code_hash, 'hex');
  const actual = Buffer.from(verificationCodeHash(req.user.id, phone, code), 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    db.prepare(`UPDATE phone_verifications SET attempts = attempts + 1 WHERE id = ?`).run(verification.id);
    return res.status(400).json({ error: 'رمز التحقق غير صحيح' });
  }
  const duplicate = db.prepare(`SELECT id, phone FROM users WHERE id <> ?`).all(req.user.id)
    .some((row) => normalizeWhatsAppPhone(row.phone) === phone);
  if (duplicate) return res.status(409).json({ error: 'هذا الرقم أصبح مرتبطًا بحساب آخر، تواصل مع الإدارة' });

  db.exec('BEGIN');
  try {
    db.prepare(`UPDATE users SET phone = ?, phone_verified_at = datetime('now') WHERE id = ?`)
      .run(phone, req.user.id);
    // A verified parent account number is also the guardian WhatsApp number for linked children.
    db.prepare(`UPDATE students SET guardian_phone = ? WHERE parent_id = ?`).run(phone, req.user.id);
    db.prepare(`UPDATE phone_verifications SET consumed_at = datetime('now') WHERE id = ?`).run(verification.id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  res.json({ ok: true, account: accountView(req.user.id), message: 'تم التحقق من الرقم وتحديث رقم واتساب المرتبط بحسابك' });
});

router.put('/account/password', requireAuth, (req, res) => {
  if (rejectAccountPrivilegeFields(req.body, res)) return;
  const currentPassword = String(req.body?.current_password || '');
  const newPassword = String(req.body?.new_password || '');
  const confirmPassword = String(req.body?.confirm_password || '');
  if (!currentPassword || !newPassword || !confirmPassword) {
    return res.status(400).json({ error: 'يرجى تعبئة كلمة المرور الحالية والجديدة وتأكيدها' });
  }
  if (!requireCurrentPassword(req.user.id, currentPassword, res)) return;
  if (newPassword.length < 8) {
    return res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل' });
  }
  if (newPassword !== confirmPassword) {
    return res.status(400).json({ error: 'كلمة المرور الجديدة وتأكيدها غير متطابقين' });
  }
  if (newPassword === currentPassword) {
    return res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تختلف عن الحالية' });
  }
  db.exec('BEGIN');
  try {
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(newPassword), req.user.id);
    // Keep this session, revoke the account's other sessions.
    db.prepare(`DELETE FROM sessions WHERE user_id = ? AND token <> ?`).run(req.user.id, req.token);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  res.json({ ok: true, message: 'تم تغيير كلمة المرور بنجاح' });
});

// ==========================================
// DASHBOARD
// ==========================================

router.get('/dashboard', requireAuth, (req, res) => {
  const today = getToday();
  const ids = getAccessibleStudentIds(req.user);
  const { sql: idsSql, params: idsParams } = inClause(ids);

  const studentCount = ids.length;
  const circleCount =
    req.user.role === 'teacher'
      ? db.prepare(`SELECT COUNT(*) AS cnt FROM circles`).get().cnt
      : db
          .prepare(`SELECT COUNT(DISTINCT circle_id) AS cnt FROM students WHERE id IN ${idsSql} AND circle_id IS NOT NULL`)
          .get(...idsParams).cnt;

  const attendanceTodayRows = db
    .prepare(
      `SELECT status, COUNT(*) AS cnt FROM attendance WHERE date = ? AND student_id IN ${idsSql} GROUP BY status`
    )
    .all(today, ...idsParams);
  const attendanceToday = { present: 0, absent: 0, late: 0, excused: 0 };
  attendanceTodayRows.forEach((r) => {
    attendanceToday[r.status] = r.cnt;
  });

  const attendanceStats = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status IN ('present', 'late') THEN 1 ELSE 0 END) AS attended
       FROM attendance
       WHERE student_id IN ${idsSql}`
    )
    .get(...idsParams);
  const attendanceRate =
    attendanceStats.total > 0 ? Math.round((attendanceStats.attended / attendanceStats.total) * 100) : 0;

  const recitationStats = db
    .prepare(
      `SELECT COUNT(*) AS total, AVG(score) AS avg_score
       FROM recitations
       WHERE student_id IN ${idsSql}`
    )
    .get(...idsParams);

  const upcomingExams = db
    .prepare(
      `SELECT e.*, c.name AS circle_name
       FROM exams e
       LEFT JOIN circles c ON c.id = e.circle_id
       WHERE e.status = 'scheduled' AND e.exam_date >= ?
       ORDER BY e.exam_date ASC
       LIMIT 4`
    )
    .all(today);

  const recentRecitations = db
    .prepare(
      `SELECT r.*, s.full_name AS student_name, c.name AS circle_name
       FROM recitations r
       JOIN students s ON s.id = r.student_id
       LEFT JOIN circles c ON c.id = r.circle_id
       WHERE r.student_id IN ${idsSql}
       ORDER BY r.date DESC, r.id DESC
       LIMIT 6`
    )
    .all(...idsParams);

  const activePlans = db
    .prepare(
      `SELECT p.*, s.full_name AS student_name
       FROM plans p
       JOIN students s ON s.id = p.student_id
       WHERE p.student_id IN ${idsSql} AND p.status = 'active'
       ORDER BY p.progress_percent DESC
       LIMIT 5`
    )
    .all(...idsParams);

  const studentsSummary = db
    .prepare(
      `SELECT s.*, c.name AS circle_name
       FROM students s
       LEFT JOIN circles c ON c.id = s.circle_id
       WHERE s.id IN ${idsSql}
       ORDER BY s.points DESC`
    )
    .all(...idsParams);

  const recentCertificates = db
    .prepare(
      `SELECT cert.*, s.full_name AS student_name
       FROM certificates cert
       JOIN students s ON s.id = cert.student_id
       WHERE cert.student_id IN ${idsSql}
       ORDER BY cert.issued_date DESC, cert.id DESC
       LIMIT 3`
    )
    .all(...idsParams);

  const unreadNotifications = unreadNotificationCount(req.user.id);
  const planningSummary = req.user.role === 'teacher'
    ? db.prepare(
        `SELECT
           (SELECT COUNT(*) FROM planning_groups) AS group_count,
           (SELECT COUNT(*) FROM plans WHERE status = 'active') AS active_plan_count,
           (SELECT COUNT(*) FROM schedule_plans WHERE status = 'planned') AS planned_count,
           (SELECT COUNT(*) FROM schedule_plans WHERE status = 'done') AS executed_count,
           (SELECT COUNT(*) FROM schedule_plans WHERE status = 'postponed') AS postponed_count,
           (SELECT COUNT(*) FROM schedule_plans) AS schedule_total`
      ).get()
    : null;
  const upcomingSchedule = req.user.role === 'teacher'
    ? db.prepare(
        `SELECT p.*, c.name AS circle_name, g.title AS planning_title
           FROM schedule_plans p
           LEFT JOIN circles c ON c.id = p.circle_id
           LEFT JOIN planning_groups g ON g.id = p.planning_group_id
          WHERE p.status = 'planned' AND p.date >= ?
          ORDER BY p.date ASC, p.id ASC LIMIT 5`
      ).all(today)
    : [];
  res.json({
    today,
    role: req.user.role,
    planningSummary,
    upcomingSchedule,
    kpis: {
      studentCount,
      circleCount,
      attendanceRate,
      attendanceToday,
      recitationCount: recitationStats.total || 0,
      avgScore: recitationStats.avg_score ? Math.round(recitationStats.avg_score) : 0,
      activePlanCount: activePlans.length,
      upcomingExamCount: upcomingExams.length,
      certificateCount: recentCertificates.length,
      totalCertificates: db
        .prepare(`SELECT COUNT(*) AS cnt FROM certificates WHERE student_id IN ${idsSql}`)
        .get(...idsParams).cnt,
    },
    upcomingExams,
    recentRecitations,
    activePlans,
    studentsSummary,
    recentCertificates,
    unreadNotifications,
    unreadMessages: 0,
  });
});

// ==========================================
// CIRCLES (الحلقات)
// ==========================================

router.get('/circles', requireAuth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT c.*, u.name AS teacher_name,
              (SELECT COUNT(*) FROM students s WHERE s.circle_id = c.id) AS student_count,
              (SELECT ROUND(AVG(r.score)) FROM recitations r WHERE r.circle_id = c.id) AS avg_score
       FROM circles c
       LEFT JOIN users u ON u.id = c.teacher_id
       ORDER BY c.id ASC`
    )
    .all();
  res.json(rows);
});

router.post('/circles', requireAuth, requireRole('teacher'), (req, res) => {
  const { name, level, schedule_days, schedule_time, room, description } = req.body || {};
  if (!name) return res.status(400).json({ error: 'اسم الحلقة مطلوب' });
  const result = db
    .prepare(
      `INSERT INTO circles (name, level, teacher_id, schedule_days, schedule_time, room, description)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(name).trim(),
      level || 'متوسط',
      req.user.id,
      schedule_days || 'الأحد، الثلاثاء، الخميس',
      schedule_time || 'بعد العصر',
      room || 'القاعة الرئيسية',
      description || ''
    );
  const created = db.prepare(`SELECT * FROM circles WHERE id = ?`).get(Number(result.lastInsertRowid));
  res.status(201).json(created);
});

router.put('/circles/:id', requireAuth, requireRole('teacher'), (req, res) => {
  const { name, level, schedule_days, schedule_time, room, description } = req.body || {};
  const existing = db.prepare(`SELECT * FROM circles WHERE id = ?`).get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'الحلقة غير موجودة' });
  db.prepare(
    `UPDATE circles
     SET name = ?, level = ?, schedule_days = ?, schedule_time = ?, room = ?, description = ?
     WHERE id = ?`
  ).run(
    name ?? existing.name,
    level ?? existing.level,
    schedule_days ?? existing.schedule_days,
    schedule_time ?? existing.schedule_time,
    room ?? existing.room,
    description ?? existing.description,
    req.params.id
  );
  res.json(db.prepare(`SELECT * FROM circles WHERE id = ?`).get(req.params.id));
});

router.delete('/circles/:id', requireAuth, requireRole('teacher'), (req, res) => {
  const existing = db.prepare(`SELECT id FROM circles WHERE id = ?`).get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'الحلقة غير موجودة' });
  db.prepare(`DELETE FROM circles WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

// ==========================================
// PARENTS / CONTACTS LIST
// ==========================================

router.get('/parents', requireAuth, requireRole('teacher'), (req, res) => {
  const rows = db
    .prepare(`SELECT id, name, email, phone FROM users WHERE role = 'parent' ORDER BY name ASC`)
    .all();
  res.json(rows);
});

router.get('/contacts', requireAuth, (req, res) => {
  let rows = [];
  if (req.user.role === 'teacher') {
    rows = db.prepare(`
      SELECT DISTINCT u.id, u.name, u.email, u.role, u.phone
      FROM users u
      WHERE u.role = 'parent'
        AND u.id IN (
          SELECT s.parent_id FROM students s
          JOIN circles c ON c.id = s.circle_id
          WHERE c.teacher_id = ? AND s.parent_id IS NOT NULL
        )
      UNION
      SELECT DISTINCT u.id, u.name, u.email, u.role, u.phone
      FROM users u
      JOIN students s ON s.user_id = u.id
      JOIN circles c ON c.id = s.circle_id
      WHERE c.teacher_id = ? AND u.role = 'student'
      UNION
      SELECT id, name, email, role, phone FROM users
      WHERE role = 'teacher' AND id <> ?
      ORDER BY 2 ASC
    `).all(req.user.id, req.user.id, req.user.id);
  } else if (req.user.role === 'parent') {
    rows = db.prepare(`
      SELECT DISTINCT u.id, u.name, u.email, u.role, u.phone
      FROM users u
      JOIN circles c ON c.teacher_id = u.id
      JOIN students s ON s.circle_id = c.id
      WHERE s.parent_id = ? AND u.role = 'teacher'
      ORDER BY u.name ASC
    `).all(req.user.id);
  } else if (req.user.role === 'student') {
    rows = db.prepare(`
      SELECT DISTINCT u.id, u.name, u.email, u.role, u.phone
      FROM users u
      JOIN circles c ON c.teacher_id = u.id
      JOIN students s ON s.circle_id = c.id
      WHERE s.user_id = ? AND u.role = 'teacher'
      ORDER BY u.name ASC
    `).all(req.user.id);
  }
  res.json(rows);
});

// ==========================================
// STUDENTS (الطلاب)
// ==========================================

router.get('/students', requireAuth, (req, res) => {
  const ids = getAccessibleStudentIds(req.user);
  const { sql: idsSql, params: idsParams } = inClause(ids);
  const { circle_id, level, q } = req.query;

  let where = `s.id IN ${idsSql}`;
  const params = [...idsParams];
  if (circle_id) {
    where += ` AND s.circle_id = ?`;
    params.push(Number(circle_id));
  }
  if (level) {
    where += ` AND s.level = ?`;
    params.push(level);
  }
  if (q) {
    where += ` AND (s.full_name LIKE ? OR s.guardian_name LIKE ? OR s.current_surah LIKE ?)`;
    const term = `%${String(q).trim()}%`;
    params.push(term, term, term);
  }

  const rows = db
    .prepare(
      `SELECT s.*, c.name AS circle_name, u.name AS parent_account_name,
              (SELECT COUNT(*) FROM recitations r WHERE r.student_id = s.id) AS recitation_count,
              (SELECT ROUND(AVG(r.score)) FROM recitations r WHERE r.student_id = s.id) AS avg_score,
              (SELECT COUNT(*) FROM attendance a WHERE a.student_id = s.id AND a.status IN ('present', 'late')) AS attended_days,
              (SELECT COUNT(*) FROM attendance a WHERE a.student_id = s.id) AS total_days
       FROM students s
       LEFT JOIN circles c ON c.id = s.circle_id
       LEFT JOIN users u ON u.id = s.parent_id
       WHERE ${where}
       ORDER BY s.points DESC, s.full_name ASC`
    )
    .all(...params);

  res.json(rows);
});

router.get('/students/:id', requireAuth, (req, res) => {
  const studentId = Number(req.params.id);
  const allowed = getAccessibleStudentIds(req.user);
  if (!allowed.includes(studentId)) {
    return res.status(403).json({ error: 'غير مصرح بعرض بيانات هذا الطالب' });
  }
  const student = db
    .prepare(
      `SELECT s.*, c.name AS circle_name, c.schedule_days, c.schedule_time
       FROM students s
       LEFT JOIN circles c ON c.id = s.circle_id
       WHERE s.id = ?`
    )
    .get(studentId);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });

  const recitations = db
    .prepare(`SELECT * FROM recitations WHERE student_id = ? ORDER BY date DESC, id DESC LIMIT 20`)
    .all(studentId);
  const attendance = db
    .prepare(`SELECT * FROM attendance WHERE student_id = ? ORDER BY date DESC LIMIT 20`)
    .all(studentId);
  const plans = db
    .prepare(`SELECT * FROM plans WHERE student_id = ? ORDER BY status ASC, id DESC`)
    .all(studentId);
  const certificates = db
    .prepare(`SELECT * FROM certificates WHERE student_id = ? ORDER BY issued_date DESC`)
    .all(studentId);
  const examResults = db
    .prepare(
      `SELECT er.*, e.title, e.scope, e.exam_date, e.max_score
       FROM exam_results er
       JOIN exams e ON e.id = er.exam_id
       WHERE er.student_id = ?
       ORDER BY e.exam_date DESC`
    )
    .all(studentId);

  res.json({ student, recitations, attendance, plans, certificates, examResults });
});

router.post('/students', requireAuth, requireRole('teacher'), (req, res) => {
  const {
    full_name,
    age,
    level,
    circle_id,
    parent_id,
    user_id,
    guardian_name,
    guardian_phone,
    total_juz_memorized,
    current_surah,
    current_ayah,
    notes,
  } = req.body || {};
  if (!full_name) return res.status(400).json({ error: 'اسم الطالب مطلوب' });
  const result = db
    .prepare(
      `INSERT INTO students (
        full_name, age, level, circle_id, parent_id, user_id, guardian_name, guardian_phone,
        total_juz_memorized, current_surah, current_ayah, notes, joined_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(full_name).trim(),
      Number(age) || 12,
      level || 'مبتدئ',
      circle_id ? Number(circle_id) : null,
      parent_id ? Number(parent_id) : null,
      user_id ? Number(user_id) : null,
      guardian_name || '',
      guardian_phone || '',
      Number(total_juz_memorized) || 0,
      current_surah || 'سورة الفاتحة',
      Number(current_ayah) || 1,
      notes || '',
      getToday()
    );
  const created = db
    .prepare(`SELECT s.*, c.name AS circle_name FROM students s LEFT JOIN circles c ON c.id = s.circle_id WHERE s.id = ?`)
    .get(Number(result.lastInsertRowid));
  res.status(201).json(created);
});

router.put('/students/:id', requireAuth, requireRole('teacher'), (req, res) => {
  const existing = db.prepare(`SELECT * FROM students WHERE id = ?`).get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'الطالب غير موجود' });
  const b = req.body || {};
  db.prepare(
    `UPDATE students
     SET full_name = ?, age = ?, level = ?, circle_id = ?, parent_id = ?, user_id = ?,
         guardian_name = ?, guardian_phone = ?, total_juz_memorized = ?,
         current_surah = ?, current_ayah = ?, points = ?, notes = ?
     WHERE id = ?`
  ).run(
    b.full_name ?? existing.full_name,
    b.age !== undefined ? Number(b.age) : existing.age,
    b.level ?? existing.level,
    b.circle_id !== undefined ? (b.circle_id ? Number(b.circle_id) : null) : existing.circle_id,
    b.parent_id !== undefined ? (b.parent_id ? Number(b.parent_id) : null) : existing.parent_id,
    b.user_id !== undefined ? (b.user_id ? Number(b.user_id) : null) : existing.user_id,
    b.guardian_name ?? existing.guardian_name,
    b.guardian_phone ?? existing.guardian_phone,
    b.total_juz_memorized !== undefined ? Number(b.total_juz_memorized) : existing.total_juz_memorized,
    b.current_surah ?? existing.current_surah,
    b.current_ayah !== undefined ? Number(b.current_ayah) : existing.current_ayah,
    b.points !== undefined ? Number(b.points) : existing.points,
    b.notes ?? existing.notes,
    req.params.id
  );
  res.json(db.prepare(`SELECT * FROM students WHERE id = ?`).get(req.params.id));
});

router.delete('/students/:id', requireAuth, requireRole('teacher'), (req, res) => {
  const existing = db.prepare(`SELECT id FROM students WHERE id = ?`).get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'الطالب غير موجود' });
  db.prepare(`DELETE FROM students WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});


// ==========================================
// FOLLOW-UP (حفظ المتابعة المتكاملة وإشعار واحد مجمّع)
// ==========================================

router.post('/followups', requireAuth, requireRole('teacher'), (req, res) => {
  const body = req.body || {};
  const studentId = Number(body.student_id);
  const date = String(body.date || getToday());
  const student = db.prepare(
    `SELECT s.*, c.name AS circle_name FROM students s LEFT JOIN circles c ON c.id = s.circle_id WHERE s.id = ?`
  ).get(studentId);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'التاريخ غير صحيح' });

  const attendanceStatus = body.attendance_status || body.attendance?.status || '';
  const attendanceNote = String(body.attendance_note || body.attendance?.note || '').trim();
  const statusLabels = { present: 'حاضر', absent: 'غائب', late: 'متأخر', excused: 'مستأذن بعذر' };
  if (attendanceStatus && !statusLabels[attendanceStatus]) {
    return res.status(400).json({ error: 'حالة الحضور غير صحيحة' });
  }
  const hifz = body.hifz && typeof body.hifz === 'object' ? body.hifz : {};
  const revision = body.revision && typeof body.revision === 'object' ? body.revision : {};
  const gradeLabels = { excellent: 'ممتاز', very_good: 'جيد جداً', good: 'جيد', needs_review: 'يحتاج إعادة' };
  const normalizePart = (part) => ({
    status: part.status || (part.surah_name ? 'done' : ''),
    surah_number: Number(part.surah_number) || 1,
    surah_name: String(part.surah_name || '').trim(),
    ayah_from: Number(part.ayah_from) || null,
    ayah_to: Number(part.ayah_to) || null,
    grade: gradeLabels[part.grade] ? part.grade : 'excellent',
    score: part.score === undefined ? 95 : Math.min(100, Math.max(0, Number(part.score) || 0)),
    notes: String(part.notes || '').trim(),
  });
  const hifzPart = normalizePart(hifz);
  const revisionPart = normalizePart(revision);
  for (const part of [hifzPart, revisionPart]) {
    if (part.status === 'done' && (!part.surah_name || !part.ayah_from || !part.ayah_to || part.ayah_to < part.ayah_from)) {
      return res.status(400).json({ error: 'يرجى إدخال السورة ونطاق الآيات للمقدار المنجز' });
    }
  }
  if (!attendanceStatus && !hifzPart.status && !revisionPart.status && !String(body.notes || '').trim()) {
    return res.status(400).json({ error: 'لا توجد متابعة لحفظها' });
  }

  const payload = { studentId, date, attendanceStatus, attendanceNote, hifzPart, revisionPart, notes: String(body.notes || '').trim() };
  const payloadHash = hashPayload(payload);
  const clientKey = String(req.headers['idempotency-key'] || body.idempotency_key || '').trim();
  const idempotencyKey = clientKey ? `followup:${clientKey}` : `followup:${studentId}:${date}:${payloadHash}`;
  const existingSubmission = db.prepare(`SELECT * FROM followup_submissions WHERE idempotency_key = ?`).get(idempotencyKey);
  if (existingSubmission) {
    return res.json({ ...JSON.parse(existingSubmission.result_json || '{}'), duplicate: true });
  }
  const previousSubmission = db.prepare(
    `SELECT * FROM followup_submissions WHERE student_id = ? AND date = ? ORDER BY id DESC LIMIT 1`
  ).get(studentId, date);
  const isCorrection = Boolean(previousSubmission && previousSubmission.payload_hash !== payloadHash);
  const previousAttendance = db.prepare(`SELECT * FROM attendance WHERE student_id = ? AND date = ?`).get(studentId, date);
  const createdRecitationIds = [];

  db.exec('BEGIN IMMEDIATE');
  try {
    if (attendanceStatus && student.circle_id) {
      db.prepare(
        `INSERT INTO attendance (circle_id, student_id, date, status, note, recorded_by)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(student_id, date) DO UPDATE SET
           status = excluded.status, note = excluded.note,
           circle_id = excluded.circle_id, recorded_by = excluded.recorded_by`
      ).run(student.circle_id, studentId, date, attendanceStatus, attendanceNote, req.user.id);
      if (attendanceStatus === 'present' && previousAttendance?.status !== 'present') {
        db.prepare(`UPDATE students SET points = points + 2 WHERE id = ?`).run(studentId);
      }
    }
    const insertRecitation = (part, type) => {
      if (part.status !== 'done') return;
      const result = db.prepare(
        `INSERT INTO recitations
          (student_id, circle_id, date, type, surah_number, surah_name, ayah_from, ayah_to,
           grade, score, mistakes_count, hesitations_count, notes, recorded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
      ).run(studentId, student.circle_id, date, type, part.surah_number, part.surah_name,
        part.ayah_from, part.ayah_to, part.grade, part.score, part.notes, req.user.id);
      createdRecitationIds.push(Number(result.lastInsertRowid));
      const points = { excellent: 15, very_good: 10, good: 6, needs_review: 2 }[part.grade];
      if (type === 'hifz') {
        db.prepare(`UPDATE students SET current_surah = ?, current_ayah = ?, points = points + ? WHERE id = ?`)
          .run(part.surah_name, part.ayah_to, points, studentId);
      } else {
        db.prepare(`UPDATE students SET points = points + ? WHERE id = ?`).run(points, studentId);
      }
    };
    insertRecitation(hifzPart, 'hifz');
    insertRecitation(revisionPart, revision.type === 'revision_far' ? 'revision_far' : 'revision_near');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const amount = (part) => part.surah_name ? `${part.surah_name} (${part.ayah_from}-${part.ayah_to})` : '—';
  const lines = [];
  if (attendanceStatus) lines.push(`- الحضور: ${statusLabels[attendanceStatus]}${attendanceNote ? ` (${attendanceNote})` : ''}.`);
  if (hifzPart.status) {
    lines.push(hifzPart.status === 'done'
      ? `- الحفظ: تم التسميع.\n- الحفظ الجديد: ${amount(hifzPart)}.\n- تقييم الحفظ: ${gradeLabels[hifzPart.grade]} (${hifzPart.score}%).`
      : '- الحفظ: لم يتم التسميع.');
  }
  if (revisionPart.status) {
    lines.push(revisionPart.status === 'done'
      ? `- المراجعة: تمت.\n- مقدار المراجعة: ${amount(revisionPart)}.\n- تقييم المراجعة: ${gradeLabels[revisionPart.grade]} (${revisionPart.score}%).`
      : '- المراجعة: لم تتم.');
  }
  const notes = [hifzPart.notes, revisionPart.notes, payload.notes].filter(Boolean).join(' ');
  if (notes) lines.push(`- ملاحظات وتوجيهات: ${notes}`);
  lines.push(`- الحلقة: ${student.circle_name || '—'}.`);
  lines.push(`- التاريخ: ${date}.`);

  const dedupeKey = `followup:${studentId}:${date}:${payloadHash}`;
  notifyParent(
    studentId,
    isCorrection ? `تصحيح متابعة ${student.full_name}` : `متابعة ${student.full_name} اليوم`,
    `السلام عليكم ورحمة الله وبركاته.\n\nولي أمر الطالب: ${student.full_name}\n\n${isCorrection ? 'تم تصحيح متابعة ابنكم:' : 'تم تسجيل متابعة ابنكم اليوم:'}\n${lines.join('\n')}\n\nنسأل الله له التوفيق والنجاح.`,
    'followup',
    { dedupeKey: `${dedupeKey}:parent`, eventType: isCorrection ? 'followup_correction' : 'followup', isCorrection, notifyGuardianWithoutAccount: true }
  );
  notifyStudent(
    studentId,
    isCorrection ? 'تصحيح متابعتك اليوم' : 'متابعتك اليوم',
    `السلام عليكم ورحمة الله وبركاته.\n${lines.join('\n')}\nنسأل الله لك التوفيق والنجاح.`,
    'followup',
    { dedupeKey: `${dedupeKey}:student`, eventType: isCorrection ? 'followup_correction' : 'followup', isCorrection }
  );

  if (attendanceStatus === 'absent') {
    const threshold = getNotificationSettings().repeated_absence_threshold;
    const absences = db.prepare(
      `SELECT COUNT(*) AS cnt FROM attendance WHERE student_id = ? AND status = 'absent' AND date >= date(?, '-30 days')`
    ).get(studentId, date).cnt;
    if (absences >= threshold) {
      notifyAdministration('غياب متكرر يحتاج متابعة',
        `سجل الطالب ${student.full_name} ${absences} غيابات خلال آخر 30 يوماً في حلقة ${student.circle_name || '—'}.`,
        { dedupeKey: `repeated-absence:${studentId}:${date}:${absences}`, eventType: 'repeated_absence', studentId, excludeUserId: req.user.id });
    }
  }

  const result = { ok: true, student_id: studentId, date, recitation_ids: createdRecitationIds, correction: isCorrection };
  db.prepare(
    `INSERT OR IGNORE INTO followup_submissions
      (idempotency_key, student_id, date, payload_hash, result_json, created_by)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(idempotencyKey, studentId, date, payloadHash, JSON.stringify(result), req.user.id);
  res.status(201).json(result);
});

// ==========================================
// ATTENDANCE (الحضور والغياب)
// ==========================================

router.get('/attendance', requireAuth, (req, res) => {
  const date = req.query.date || getToday();
  const circleId = req.query.circle_id ? Number(req.query.circle_id) : null;
  const ids = getAccessibleStudentIds(req.user);
  const { sql: idsSql, params: idsParams } = inClause(ids);

  let where = `s.id IN ${idsSql}`;
  const params = [date, ...idsParams];
  if (circleId) {
    where += ` AND s.circle_id = ?`;
    params.push(circleId);
  }

  const rows = db
    .prepare(
      `SELECT s.id AS student_id, s.full_name, s.level, s.circle_id, c.name AS circle_name,
              a.id AS attendance_id, a.status, a.note, COALESCE(a.date, ?) AS date
       FROM students s
       LEFT JOIN circles c ON c.id = s.circle_id
       LEFT JOIN attendance a ON a.student_id = s.id AND a.date = ?
       WHERE ${where}
       ORDER BY c.id ASC, s.full_name ASC`
    )
    .all(date, date, ...params.slice(1));

  res.json(rows);
});

router.post('/attendance/bulk', requireAuth, requireRole('teacher'), (req, res) => {
  const { date, records } = req.body || {};
  const targetDate = date || getToday();
  if (!Array.isArray(records) || !records.length) {
    return res.status(400).json({ error: 'لا توجد سجلات حضور لحفظها' });
  }
  const statusLabels = { present: 'حاضر', absent: 'غائب', late: 'متأخر', excused: 'مستأذن بعذر' };
  const clientKey = String(req.headers['idempotency-key'] || req.body?.idempotency_key || '').trim();
  let saved = 0;

  records.forEach((rec) => {
    if (!rec.student_id || !statusLabels[rec.status]) return;
    const student = db.prepare(
      `SELECT s.*, c.name AS circle_name FROM students s LEFT JOIN circles c ON c.id = s.circle_id WHERE s.id = ?`
    ).get(rec.student_id);
    if (!student) return;
    const cid = rec.circle_id || student.circle_id;
    if (!cid) return;
    const previous = db.prepare(`SELECT * FROM attendance WHERE student_id = ? AND date = ?`).get(student.id, targetDate);
    const changed = previous && (previous.status !== rec.status || String(previous.note || '') !== String(rec.note || ''));
    db.prepare(
      `INSERT INTO attendance (circle_id, student_id, date, status, note, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(student_id, date) DO UPDATE SET
         status = excluded.status, note = excluded.note,
         circle_id = excluded.circle_id, recorded_by = excluded.recorded_by`
    ).run(cid, student.id, targetDate, rec.status, rec.note || '', req.user.id);
    saved += 1;
    if (rec.status === 'present' && previous?.status !== 'present') {
      db.prepare(`UPDATE students SET points = points + 2 WHERE id = ?`).run(student.id);
    }
    if (previous && !changed) return;

    const version = hashPayload({ status: rec.status, note: rec.note || '' }).slice(0, 12);
    const baseKey = clientKey
      ? `attendance:${clientKey}:${student.id}`
      : `attendance:${student.id}:${targetDate}:${version}`;
    const correction = Boolean(previous && changed);
    const titlePrefix = correction ? 'تصحيح: ' : '';
    const details = `الحضور: ${statusLabels[rec.status]}.${rec.note ? ` الملاحظة: ${rec.note}.` : ''} الحلقة: ${student.circle_name || '—'}. التاريخ: ${targetDate}.`;
    notifyParent(
      student.id,
      `${titlePrefix}متابعة ${student.full_name}`,
      `السلام عليكم ورحمة الله وبركاته.\nولي أمر الطالب: ${student.full_name}\n${details}`,
      'attendance',
      { dedupeKey: `${baseKey}:parent`, eventType: correction ? 'attendance_correction' : 'attendance', isCorrection: correction, aggregate: true, notifyGuardianWithoutAccount: true }
    );
    notifyStudent(
      student.id,
      `${titlePrefix}تسجيل الحضور`,
      details,
      'attendance',
      { dedupeKey: `${baseKey}:student`, eventType: correction ? 'attendance_correction' : 'attendance', isCorrection: correction, aggregate: true }
    );

    if (rec.status === 'absent') {
      const threshold = getNotificationSettings().repeated_absence_threshold;
      const absences = db.prepare(
        `SELECT COUNT(*) AS cnt FROM attendance WHERE student_id = ? AND status = 'absent' AND date >= date(?, '-30 days')`
      ).get(student.id, targetDate).cnt;
      if (absences >= threshold) {
        notifyAdministration(
          'غياب متكرر يحتاج متابعة',
          `سجل الطالب ${student.full_name} ${absences} غيابات خلال آخر 30 يوماً في حلقة ${student.circle_name || '—'}.`,
          { dedupeKey: `repeated-absence:${student.id}:${targetDate}:${absences}`, eventType: 'repeated_absence', studentId: student.id, excludeUserId: req.user.id }
        );
      }
    }
  });

  res.json({ ok: true, count: saved, date: targetDate });
});

router.get('/attendance/history', requireAuth, (req, res) => {
  const ids = getAccessibleStudentIds(req.user);
  const { sql: idsSql, params: idsParams } = inClause(ids);
  const { student_id, circle_id } = req.query;
  let where = `a.student_id IN ${idsSql}`;
  const params = [...idsParams];
  if (student_id) {
    where += ` AND a.student_id = ?`;
    params.push(Number(student_id));
  }
  if (circle_id) {
    where += ` AND a.circle_id = ?`;
    params.push(Number(circle_id));
  }
  const rows = db
    .prepare(
      `SELECT a.*, s.full_name AS student_name, c.name AS circle_name
       FROM attendance a
       JOIN students s ON s.id = a.student_id
       LEFT JOIN circles c ON c.id = a.circle_id
       WHERE ${where}
       ORDER BY a.date DESC, a.id DESC
       LIMIT 100`
    )
    .all(...params);
  res.json(rows);
});

// ==========================================
// RECITATIONS (التسميع والحفظ والمراجعة)
// ==========================================

router.get('/recitations', requireAuth, (req, res) => {
  const ids = getAccessibleStudentIds(req.user);
  const { sql: idsSql, params: idsParams } = inClause(ids);
  const { student_id, circle_id, type } = req.query;

  let where = `r.student_id IN ${idsSql}`;
  const params = [...idsParams];
  if (student_id) {
    where += ` AND r.student_id = ?`;
    params.push(Number(student_id));
  }
  if (circle_id) {
    where += ` AND r.circle_id = ?`;
    params.push(Number(circle_id));
  }
  if (type) {
    where += ` AND r.type = ?`;
    params.push(type);
  }

  const rows = db
    .prepare(
      `SELECT r.*, s.full_name AS student_name, c.name AS circle_name
       FROM recitations r
       JOIN students s ON s.id = r.student_id
       LEFT JOIN circles c ON c.id = r.circle_id
       WHERE ${where}
       ORDER BY r.date DESC, r.id DESC
       LIMIT 150`
    )
    .all(...params);
  res.json(rows);
});

router.post('/recitations', requireAuth, requireRole('teacher'), (req, res) => {
  const {
    student_id,
    date,
    type,
    surah_number,
    surah_name,
    ayah_from,
    ayah_to,
    grade,
    score,
    mistakes_count,
    hesitations_count,
    notes,
  } = req.body || {};
  if (!student_id || !surah_name || !ayah_from || !ayah_to) {
    return res.status(400).json({ error: 'يرجى تحديد الطالب والسورة ونطاق الآيات' });
  }
  const student = db.prepare(`SELECT * FROM students WHERE id = ?`).get(Number(student_id));
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  const recitationClientKey = String(req.headers['idempotency-key'] || req.body?.idempotency_key || '').trim();
  if (recitationClientKey) {
    const prior = db.prepare(`SELECT result_json FROM followup_submissions WHERE idempotency_key = ?`)
      .get(`recitation:${recitationClientKey}`);
    if (prior) return res.json({ ...JSON.parse(prior.result_json || '{}'), duplicate: true });
  }

  const gradePoints = { excellent: 15, very_good: 10, good: 6, needs_review: 2 };
  const validGrade = gradePoints[grade] !== undefined ? grade : 'excellent';
  const validType = ['hifz', 'revision_near', 'revision_far', 'tilawah'].includes(type) ? type : 'hifz';
  const recDate = date || getToday();

  const result = db
    .prepare(
      `INSERT INTO recitations (
        student_id, circle_id, date, type, surah_number, surah_name,
        ayah_from, ayah_to, grade, score, mistakes_count, hesitations_count, notes, recorded_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      student.id,
      student.circle_id,
      recDate,
      validType,
      Number(surah_number) || 1,
      String(surah_name).trim(),
      Number(ayah_from),
      Number(ayah_to),
      validGrade,
      score !== undefined ? Number(score) : 95,
      Number(mistakes_count) || 0,
      Number(hesitations_count) || 0,
      notes || '',
      req.user.id
    );

  // Update student progress & award points
  const earned = gradePoints[validGrade];
  if (validType === 'hifz') {
    db.prepare(
      `UPDATE students SET current_surah = ?, current_ayah = ?, points = points + ? WHERE id = ?`
    ).run(String(surah_name).trim(), Number(ayah_to), earned, student.id);
  } else {
    db.prepare(`UPDATE students SET points = points + ? WHERE id = ?`).run(earned, student.id);
  }

  const typeLabels = {
    hifz: 'حفظ جديد',
    revision_near: 'مراجعة قريبة',
    revision_far: 'مراجعة بعيدة',
    tilawah: 'تلاوة',
  };
  const gradeLabels = {
    excellent: 'ممتاز',
    very_good: 'جيد جداً',
    good: 'جيد',
    needs_review: 'يحتاج إعادة',
  };
  const dedupeDateKey = `${student.id}:${validType}:${recDate}:${ayah_from}-${ayah_to}`;
  if (validType === 'hifz') {
    const completed = validGrade === 'excellent' || validGrade === 'very_good';
    notifyStudent(
      student.id,
      completed ? 'أحسنت! سمّعت مقدارك اليومي، استمر' : 'يوجد تسميع يحتاج إلى مزيد من المراجعة',
      `${surah_name} (${ayah_from}-${ayah_to}) بتقدير ${gradeLabels[validGrade]} (${score ?? 95}%).`,
      'recitation',
      { dedupeKey: `${dedupeDateKey}:student`, aggregate: true }
    );
    notifyParent(
      student.id,
      completed ? `أحسنت! أتمّ ابنك ${student.full_name} التسميع اليوم` : `لم يكتمل تسميع المقدار المحدد لابنك ${student.full_name}`,
      `${surah_name} (${ayah_from}-${ayah_to}) بتقدير ${gradeLabels[validGrade]} (${score ?? 95}%).`,
      'recitation',
      { dedupeKey: `${dedupeDateKey}:parent`, notifyGuardianWithoutAccount: true, aggregate: true }
    );
  } else if (validType === 'revision_near' || validType === 'revision_far') {
    notifyStudent(
      student.id,
      validGrade === 'excellent' || validGrade === 'very_good'
        ? 'ممتاز! أتممت مراجعتك اليومية'
        : 'لم تُكمل مراجعتك اليومية',
      `${surah_name} (${ayah_from}-${ayah_to}) — التقدير: ${gradeLabels[validGrade]}.`,
      'review',
      { dedupeKey: `${dedupeDateKey}:student`, aggregate: true }
    );
    notifyParent(
      student.id,
      validGrade === 'excellent' || validGrade === 'very_good'
        ? `أتمّ ابنك ${student.full_name} المراجعة بنجاح`
        : `يحتاج ابنك ${student.full_name} إلى مزيد من الاهتمام بالمراجعة`,
      `${surah_name} (${ayah_from}-${ayah_to}) — التقدير: ${gradeLabels[validGrade]}.`,
      'review',
      { dedupeKey: `${dedupeDateKey}:parent`, notifyGuardianWithoutAccount: true, aggregate: true }
    );
  } else {
    notifyStudentAndParent(
      student.id,
      `تم تسجيل تلاوة لـ ${student.full_name}`,
      `${surah_name} (${ayah_from}-${ayah_to}) بتقدير ${gradeLabels[validGrade]} (${score ?? 95}%).`,
      'recitation',
      { dedupeKey: `${dedupeDateKey}:tilawah`, aggregate: true, notifyGuardianWithoutAccount: true }
    );
  }

  const created = db
    .prepare(
      `SELECT r.*, s.full_name AS student_name, c.name AS circle_name
       FROM recitations r JOIN students s ON s.id = r.student_id
       LEFT JOIN circles c ON c.id = r.circle_id
       WHERE r.id = ?`
    )
    .get(Number(result.lastInsertRowid));
  if (recitationClientKey) {
    db.prepare(
      `INSERT OR IGNORE INTO followup_submissions
        (idempotency_key, student_id, date, payload_hash, result_json, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(`recitation:${recitationClientKey}`, student.id, recDate,
      hashPayload({ validType, surah_name, ayah_from, ayah_to, validGrade }),
      JSON.stringify(created), req.user.id);
  }
  res.status(201).json(created);
});

router.delete('/recitations/:id', requireAuth, requireRole('teacher'), (req, res) => {
  db.prepare(`DELETE FROM recitations WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

// ==========================================
// MEMORIZATION PLANS (خطط الحفظ)
// ==========================================

router.get('/plans', requireAuth, (req, res) => {
  const ids = getAccessibleStudentIds(req.user);
  const { sql: idsSql, params: idsParams } = inClause(ids);
  const rows = db
    .prepare(
      `SELECT p.*, s.full_name AS student_name, c.name AS circle_name,
              g.title AS planning_title
       FROM plans p
       JOIN students s ON s.id = p.student_id
       LEFT JOIN circles c ON c.id = s.circle_id
       LEFT JOIN planning_groups g ON g.id = p.planning_group_id
       WHERE p.student_id IN ${idsSql}
       ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, p.id DESC`
    )
    .all(...idsParams);
  res.json(rows);
});

router.post('/plans', requireAuth, requireRole('teacher'), (req, res) => {
  const { student_id, title, type, surah_from, surah_to, daily_target, start_date, end_date, progress_percent, notes } =
    req.body || {};
  if (!student_id || !title || !surah_from || !surah_to || !daily_target) {
    return res.status(400).json({ error: 'يرجى تعبئة بيانات الخطة الأساسية' });
  }
  const pct = Math.min(100, Math.max(0, Number(progress_percent) || 0));
  const status = pct >= 100 ? 'completed' : 'active';
  const result = db
    .prepare(
      `INSERT INTO plans (student_id, title, type, surah_from, surah_to, daily_target, start_date, end_date, progress_percent, status, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      Number(student_id),
      String(title).trim(),
      ['hifz', 'revision', 'tilawah'].includes(type) ? type : 'hifz',
      surah_from,
      surah_to,
      daily_target,
      start_date || getToday(),
      end_date || getToday(),
      pct,
      status,
      notes || '',
      req.user.id
    );
  notifyStudentAndParent(
    Number(student_id),
    'خطة حفظ جديدة',
    `تمت إضافة خطة "${title}" (${surah_from} إلى ${surah_to}) — ${daily_target}.`,
    'plan',
    { dedupeKey: `plan:${result.lastInsertRowid}:created`, eventType: 'plan_created', notifyGuardianWithoutAccount: true }
  );
  const created = db
    .prepare(`SELECT p.*, s.full_name AS student_name FROM plans p JOIN students s ON s.id = p.student_id WHERE p.id = ?`)
    .get(Number(result.lastInsertRowid));
  res.status(201).json(created);
});

router.put('/plans/:id', requireAuth, (req, res) => {
  const existing = db.prepare(`SELECT * FROM plans WHERE id = ?`).get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'الخطة غير موجودة' });

  const allowed = getAccessibleStudentIds(req.user);
  if (!allowed.includes(existing.student_id)) {
    return res.status(403).json({ error: 'غير مصرح بتعديل هذه الخطة' });
  }
  const b = req.body || {};
  const pct =
    b.progress_percent !== undefined ? Math.min(100, Math.max(0, Number(b.progress_percent))) : existing.progress_percent;
  const status = b.status ?? (pct >= 100 ? 'completed' : existing.status === 'completed' && pct < 100 ? 'active' : existing.status);

  db.prepare(
    `UPDATE plans
     SET title = ?, daily_target = ?, progress_percent = ?, status = ?, notes = ?, end_date = ?
     WHERE id = ?`
  ).run(
    b.title ?? existing.title,
    b.daily_target ?? existing.daily_target,
    pct,
    status,
    b.notes ?? existing.notes,
    b.end_date ?? existing.end_date,
    req.params.id
  );
  const updated = db.prepare(`SELECT * FROM plans WHERE id = ?`).get(req.params.id);
  if (pct >= 100 && existing.progress_percent < 100) {
    const student = db.prepare(`SELECT full_name FROM students WHERE id = ?`).get(existing.student_id);
    notifyStudent(
      existing.student_id,
      'أكملت هدفك الشهري، مبارك لك هذا الإنجاز',
      `تم إكمال خطة «${b.title ?? existing.title}» بنجاح.`,
      'plan',
      { dedupeKey: `plan:completed:${existing.id}:student` }
    );
    notifyParent(
      existing.student_id,
      `أتمّ ابنك ${student?.full_name || ''} المقدار المحدد في خطة الحفظ`,
      `تم إكمال خطة «${b.title ?? existing.title}» بنجاح.`,
      'plan',
      { dedupeKey: `plan:completed:${existing.id}:parent` }
    );
  }
  if (updated.title !== existing.title || updated.daily_target !== existing.daily_target || updated.end_date !== existing.end_date) {
    const version = hashPayload({ title: updated.title, target: updated.daily_target, end: updated.end_date }).slice(0, 12);
    notifyStudentAndParent(existing.student_id, 'تصحيح: تحديث خطة الحفظ',
      `الخطة: ${updated.title} — الهدف اليومي: ${updated.daily_target} — تاريخ الانتهاء: ${updated.end_date}.`,
      'plan', { dedupeKey: `plan:${existing.id}:correction:${version}`, eventType: 'plan_correction', isCorrection: true, notifyGuardianWithoutAccount: true });
  }
  res.json(updated);
});

router.delete('/plans/:id', requireAuth, requireRole('teacher'), (req, res) => {
  db.prepare(`DELETE FROM plans WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

// ==========================================
// LESSON & ACTIVITY PLANS (خطط الدروس والأنشطة)
// ==========================================

function readSchedulePlan(body) {
  const text = (v) => String(v ?? '').trim();
  const count = (v) => (text(v) === '' ? null : Number(v));
  const plan = {
    kind: body.kind,
    circle_id: body.circle_id ? Number(body.circle_id) : null,
    title: text(body.title),
    date: text(body.date),
    place: text(body.place),
    target_count: count(body.target_count),
    participants_count: count(body.participants_count),
    status: body.status || 'planned',
    notes: text(body.notes),
    planning_group_id: body.planning_group_id ? Number(body.planning_group_id) : null,
    executed_at: text(body.executed_at) || null,
  };
  const validCount = (n) => n === null || (Number.isInteger(n) && n >= 0);
  const valid =
    ['lesson', 'activity'].includes(plan.kind) &&
    ['planned', 'done', 'postponed', 'cancelled'].includes(plan.status) &&
    plan.title &&
    plan.place &&
    /^\d{4}-\d{2}-\d{2}$/.test(plan.date) &&
    validCount(plan.target_count) &&
    validCount(plan.participants_count) &&
    (!plan.executed_at || /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/.test(plan.executed_at)) &&
    (plan.planning_group_id === null || db.prepare(`SELECT id FROM planning_groups WHERE id = ?`).get(plan.planning_group_id)) &&
    (plan.circle_id === null || db.prepare(`SELECT id FROM circles WHERE id = ?`).get(plan.circle_id));
  return valid ? plan : null;
}

const SCHEDULE_ERROR = 'يرجى إدخال الاسم والتاريخ والمكان، وأن تكون الأعداد صحيحة';

router.get('/schedule-plans', requireAuth, requireRole('teacher'), (_req, res) => {
  res.json(
    db
      .prepare(
        `SELECT p.*, c.name AS circle_name, g.title AS planning_title,
                s.full_name AS student_name
           FROM schedule_plans p
           LEFT JOIN circles c ON c.id = p.circle_id
           LEFT JOIN planning_groups g ON g.id = p.planning_group_id
           LEFT JOIN students s ON s.id = g.student_id
          ORDER BY p.date DESC, p.id DESC`
      )
      .all()
  );
});

router.post('/schedule-plans', requireAuth, requireRole('teacher'), (req, res) => {
  const plan = readSchedulePlan(req.body || {});
  if (!plan) return res.status(400).json({ error: SCHEDULE_ERROR });
  plan.executed_at = plan.status === 'done'
    ? (plan.executed_at || `${plan.date} 00:00:00`)
    : null;
  const columns = Object.keys(plan);
  const result = db
    .prepare(`INSERT INTO schedule_plans (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...Object.values(plan));
  const createdId = Number(result.lastInsertRowid);
  const students = plan.circle_id
    ? db.prepare(`SELECT id FROM students WHERE circle_id = ?`).all(plan.circle_id)
    : db.prepare(`SELECT id FROM students`).all();
  students.forEach((student) => {
    notifyStudent(
      student.id,
      plan.kind === 'lesson' ? 'لديك درس جديد ضمن خطة الحلقة' : 'نذكرك بموعد النشاط القادم',
      `${plan.title} — الموعد: ${plan.date}، المكان: ${plan.place}.`,
      'activity',
      { dedupeKey: `schedule:${createdId}:student:${student.id}`, sourceType: 'schedule', sourceId: createdId }
    );
    notifyParent(
      student.id,
      plan.kind === 'lesson' ? 'تم تحديد موعد درس جديد لابنكم' : 'نحيطكم علماً بوجود نشاط قادم للحلقة',
      `${plan.title} — الموعد: ${plan.date}، المكان: ${plan.place}.`,
      'activity',
      { dedupeKey: `schedule:${createdId}:parent:${student.id}`, sourceType: 'schedule', sourceId: createdId }
    );
  });
  notifyTeachers(plan.kind === 'lesson' ? 'درس جديد في خطة الحلقة' : 'نشاط جديد في خطة الحلقة',
    `${plan.title} — الموعد: ${plan.date}، المكان: ${plan.place}.`,
    { category: 'activity', eventType: 'schedule_created', dedupeKey: `schedule:${createdId}:teachers`, excludeUserId: req.user.id });
  res.status(201).json({ id: createdId, ...plan });
});

router.put('/schedule-plans/:id', requireAuth, requireRole('teacher'), (req, res) => {
  const existing = db.prepare(`SELECT * FROM schedule_plans WHERE id = ?`).get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'الخطة غير موجودة' });
  const plan = readSchedulePlan({ ...existing, ...req.body });
  if (!plan) return res.status(400).json({ error: SCHEDULE_ERROR });
  plan.executed_at = plan.status === 'done'
    ? (plan.executed_at || existing.executed_at || `${plan.date} 00:00:00`)
    : null;
  const columns = Object.keys(plan);
  db.prepare(
    `UPDATE schedule_plans
        SET ${columns.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now')
      WHERE id = ?`
  ).run(...Object.values(plan), existing.id);

  // Execution bookkeeping (status/participants/notes) must not spam families
  // with a "correction". Notify only when what/where/when actually changes.
  const scheduleChanged = ['kind', 'circle_id', 'title', 'date', 'place']
    .some((key) => String(existing[key] ?? '') !== String(plan[key] ?? ''));
  if (scheduleChanged) {
    const version = hashPayload({
      kind: plan.kind, circle: plan.circle_id, title: plan.title,
      date: plan.date, place: plan.place,
    }).slice(0, 12);
    const students = plan.circle_id
      ? db.prepare(`SELECT id FROM students WHERE circle_id = ?`).all(plan.circle_id)
      : db.prepare(`SELECT id FROM students`).all();
    students.forEach((student) => {
      notifyStudent(
        student.id,
        'تم تحديث جدول الدروس والأنشطة',
        `${plan.title} — الموعد الجديد: ${plan.date}، المكان: ${plan.place}.`,
        'activity',
        { dedupeKey: `schedule:${existing.id}:update:${version}:student:${student.id}` }
      );
      notifyParent(
        student.id,
        'تم تحديث خطة الدروس والأنشطة',
        `${plan.title} — الموعد الجديد: ${plan.date}، المكان: ${plan.place}.`,
        'activity',
        { dedupeKey: `schedule:${existing.id}:update:${version}:parent:${student.id}` }
      );
    });
    notifyTeachers('تصحيح: تحديث خطة الدروس والأنشطة',
      `${plan.title} — الموعد: ${plan.date}، المكان: ${plan.place}.`,
      { category: 'activity', eventType: 'schedule_correction', dedupeKey: `schedule:${existing.id}:correction:${version}:teachers`, excludeUserId: req.user.id, isCorrection: true });
  }
  res.json({ id: existing.id, ...plan });
});

router.delete('/schedule-plans/:id', requireAuth, requireRole('teacher'), (req, res) => {
  db.prepare(`DELETE FROM schedule_plans WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

// ==========================================
// UNIFIED PLANNING + EXECUTED (التخطيط والمنفذ)
// ==========================================

function planningPayload(req) {
  const ids = getAccessibleStudentIds(req.user);
  const { sql: idsSql, params: idsParams } = inClause(ids);
  const plans = db.prepare(
    `SELECT p.*, s.full_name AS student_name, c.name AS circle_name,
            g.title AS planning_title
       FROM plans p
       JOIN students s ON s.id = p.student_id
       LEFT JOIN circles c ON c.id = s.circle_id
       LEFT JOIN planning_groups g ON g.id = p.planning_group_id
      WHERE p.student_id IN ${idsSql}
      ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, p.id DESC`
  ).all(...idsParams);
  const schedulePlans = req.user.role === 'teacher'
    ? db.prepare(
        `SELECT p.*, c.name AS circle_name, g.title AS planning_title,
                s.full_name AS student_name
           FROM schedule_plans p
           LEFT JOIN circles c ON c.id = p.circle_id
           LEFT JOIN planning_groups g ON g.id = p.planning_group_id
           LEFT JOIN students s ON s.id = g.student_id
          ORDER BY p.date DESC, p.id DESC`
      ).all()
    : [];
  const groups = db.prepare(
    `SELECT g.*, s.full_name AS student_name, c.name AS circle_name,
            (SELECT COUNT(*) FROM plans p WHERE p.planning_group_id = g.id) AS plan_count,
            (SELECT COUNT(*) FROM schedule_plans sp WHERE sp.planning_group_id = g.id) AS schedule_count,
            (SELECT COUNT(*) FROM schedule_plans sp
              WHERE sp.planning_group_id = g.id AND sp.status = 'done') AS executed_count
       FROM planning_groups g
       LEFT JOIN students s ON s.id = g.student_id
       LEFT JOIN circles c ON c.id = g.circle_id
      WHERE (? = 'teacher' OR g.student_id IN ${idsSql})
      ORDER BY g.created_at DESC, g.id DESC`
  ).all(req.user.role, ...idsParams);
  return {
    groups,
    plans,
    schedule_plans: schedulePlans,
    summary: {
      hifz: plans.filter((p) => p.type === 'hifz').length,
      revision: plans.filter((p) => p.type === 'revision').length,
      lessons: schedulePlans.filter((p) => p.kind === 'lesson').length,
      activities: schedulePlans.filter((p) => p.kind === 'activity').length,
      executed: schedulePlans.filter((p) => p.status === 'done').length,
      planned: schedulePlans.filter((p) => p.status === 'planned').length,
    },
  };
}

router.get('/planning', requireAuth, (req, res) => {
  res.json(planningPayload(req));
});

router.post('/planning', requireAuth, requireRole('teacher'), (req, res) => {
  const body = req.body || {};
  const enabled = (section) => Boolean(section && section.enabled !== false && Object.keys(section).length);
  const sections = {
    hifz: enabled(body.hifz) ? body.hifz : null,
    revision: enabled(body.revision) ? body.revision : null,
    lesson: enabled(body.lesson) ? body.lesson : null,
    activity: enabled(body.activity) ? body.activity : null,
  };
  if (!Object.values(sections).some(Boolean)) {
    return res.status(400).json({ error: 'فعّل قسمًا واحدًا على الأقل من التخطيط' });
  }
  const studentId = body.student_id ? Number(body.student_id) : null;
  const circleId = body.circle_id ? Number(body.circle_id) : null;
  const student = studentId
    ? db.prepare(`SELECT id, full_name, circle_id FROM students WHERE id = ?`).get(studentId)
    : null;
  if ((sections.hifz || sections.revision) && !student) {
    return res.status(400).json({ error: 'اختر الطالب لخطة الحفظ أو المراجعة' });
  }
  if (circleId && !db.prepare(`SELECT id FROM circles WHERE id = ?`).get(circleId)) {
    return res.status(400).json({ error: 'الحلقة غير موجودة' });
  }

  const readStudyPlan = (section, type) => {
    if (!section) return null;
    const plan = {
      title: String(section.title || '').trim(),
      type,
      surah_from: String(section.surah_from || '').trim(),
      surah_to: String(section.surah_to || '').trim(),
      daily_target: String(section.daily_target || '').trim(),
      start_date: String(section.start_date || getToday()).trim(),
      end_date: String(section.end_date || getToday()).trim(),
      notes: String(section.notes || '').trim(),
    };
    const valid = plan.title && plan.surah_from && plan.surah_to && plan.daily_target &&
      /^\d{4}-\d{2}-\d{2}$/.test(plan.start_date) &&
      /^\d{4}-\d{2}-\d{2}$/.test(plan.end_date) &&
      plan.end_date >= plan.start_date;
    return valid ? plan : false;
  };
  const hifz = readStudyPlan(sections.hifz, 'hifz');
  const revision = readStudyPlan(sections.revision, 'revision');
  if (hifz === false || revision === false) {
    return res.status(400).json({ error: 'أكمل عنوان الحفظ/المراجعة والنطاق والهدف اليومي والتواريخ' });
  }
  const effectiveCircleId = circleId || student?.circle_id || null;
  const lesson = sections.lesson
    ? readSchedulePlan({ ...sections.lesson, kind: 'lesson', circle_id: sections.lesson.circle_id || effectiveCircleId })
    : null;
  const activity = sections.activity
    ? readSchedulePlan({ ...sections.activity, kind: 'activity', circle_id: sections.activity.circle_id || effectiveCircleId })
    : null;
  if ((sections.lesson && !lesson) || (sections.activity && !activity)) {
    return res.status(400).json({ error: SCHEDULE_ERROR });
  }

  let groupId;
  const createdPlans = [];
  const createdSchedule = [];
  db.exec('BEGIN');
  try {
    const group = db.prepare(
      `INSERT INTO planning_groups (title, student_id, circle_id, created_by)
       VALUES (?, ?, ?, ?)`
    ).run(
      String(body.title || hifz?.title || revision?.title || lesson?.title || activity?.title || 'خطة جديدة').trim(),
      studentId,
      effectiveCircleId,
      req.user.id
    );
    groupId = Number(group.lastInsertRowid);
    [hifz, revision].filter(Boolean).forEach((plan) => {
      const result = db.prepare(
        `INSERT INTO plans
           (student_id, title, type, surah_from, surah_to, daily_target,
            start_date, end_date, progress_percent, status, notes, created_by, planning_group_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, ?, ?)`
      ).run(studentId, plan.title, plan.type, plan.surah_from, plan.surah_to,
        plan.daily_target, plan.start_date, plan.end_date, plan.notes, req.user.id, groupId);
      createdPlans.push(Number(result.lastInsertRowid));
    });
    [lesson, activity].filter(Boolean).forEach((plan) => {
      plan.planning_group_id = groupId;
      plan.executed_at = plan.status === 'done'
        ? (plan.executed_at || `${plan.date} 00:00:00`)
        : null;
      const columns = Object.keys(plan);
      const result = db.prepare(
        `INSERT INTO schedule_plans (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
      ).run(...Object.values(plan));
      createdSchedule.push(Number(result.lastInsertRowid));
    });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  // One combined, deduplicated notification instead of four separate ones.
  const lines = [
    hifz ? `الحفظ: ${hifz.title} (${hifz.surah_from} إلى ${hifz.surah_to}) — ${hifz.daily_target}` : '',
    revision ? `المراجعة: ${revision.title} (${revision.surah_from} إلى ${revision.surah_to}) — ${revision.daily_target}` : '',
    lesson ? `الدرس: ${lesson.title} — ${lesson.date}، ${lesson.place}` : '',
    activity ? `النشاط: ${activity.title} — ${activity.date}، ${activity.place}` : '',
  ].filter(Boolean);
  const notifiedStudents = new Set();
  if (studentId) notifiedStudents.add(studentId);
  if (lesson || activity) {
    const rows = effectiveCircleId
      ? db.prepare(`SELECT id FROM students WHERE circle_id = ?`).all(effectiveCircleId)
      : db.prepare(`SELECT id FROM students`).all();
    rows.forEach((row) => notifiedStudents.add(row.id));
  }
  notifiedStudents.forEach((id) => {
    notifyStudentAndParent(
      id,
      'خطة جديدة في التخطيط',
      lines.join('\n'),
      'plan',
      {
        dedupeKey: `planning-group:${groupId}:student:${id}`,
        eventType: 'planning_created',
        sourceType: 'planning_group',
        sourceId: groupId,
        notifyGuardianWithoutAccount: true,
      }
    );
  });
  notifyTeachers('تم إنشاء تخطيط جديد', lines.join('\n'), {
    category: 'plan',
    eventType: 'planning_created',
    dedupeKey: `planning-group:${groupId}:teachers`,
    excludeUserId: req.user.id,
    sourceType: 'planning_group',
    sourceId: groupId,
  });

  res.status(201).json({
    ok: true,
    planning_group_id: groupId,
    plan_ids: createdPlans,
    schedule_plan_ids: createdSchedule,
    ...planningPayload(req),
  });
});

router.get('/executed', requireAuth, requireRole('teacher'), (req, res) => {
  const rows = db.prepare(
    `SELECT p.*, c.name AS circle_name, g.title AS planning_title,
            s.full_name AS student_name,
            CASE WHEN p.target_count > 0 AND p.participants_count IS NOT NULL
              THEN ROUND(100.0 * p.participants_count / p.target_count)
              ELSE NULL END AS participation_percent
       FROM schedule_plans p
       LEFT JOIN circles c ON c.id = p.circle_id
       LEFT JOIN planning_groups g ON g.id = p.planning_group_id
       LEFT JOIN students s ON s.id = g.student_id
      ORDER BY CASE p.status WHEN 'planned' THEN 0 WHEN 'postponed' THEN 1 WHEN 'done' THEN 2 ELSE 3 END,
               p.date DESC, p.id DESC`
  ).all();
  const summary = {
    total: rows.length,
    planned: rows.filter((r) => r.status === 'planned').length,
    done: rows.filter((r) => r.status === 'done').length,
    postponed: rows.filter((r) => r.status === 'postponed').length,
    cancelled: rows.filter((r) => r.status === 'cancelled').length,
    lessons_done: rows.filter((r) => r.kind === 'lesson' && r.status === 'done').length,
    activities_done: rows.filter((r) => r.kind === 'activity' && r.status === 'done').length,
  };
  summary.completion_percent = summary.total
    ? Math.round((summary.done / summary.total) * 100)
    : 0;
  res.json({ items: rows, summary });
});

// ==========================================
// EXAMS (الاختبارات)
// ==========================================

router.get('/exams', requireAuth, (req, res) => {
  const ids = getAccessibleStudentIds(req.user);
  const { sql: idsSql, params: idsParams } = inClause(ids);
  const exams = db
    .prepare(
      `SELECT e.*, c.name AS circle_name
       FROM exams e
       LEFT JOIN circles c ON c.id = e.circle_id
       ORDER BY CASE e.status WHEN 'scheduled' THEN 0 ELSE 1 END, e.exam_date ASC`
    )
    .all();

  const resultsStmt = db.prepare(
    `SELECT er.*, s.full_name AS student_name
     FROM exam_results er
     JOIN students s ON s.id = er.student_id
     WHERE er.exam_id = ? AND er.student_id IN ${idsSql}
     ORDER BY er.score DESC`
  );
  const enriched = exams.map((exam) => ({
    ...exam,
    results: resultsStmt.all(exam.id, ...idsParams),
  }));
  res.json(enriched);
});

router.post('/exams', requireAuth, requireRole('teacher'), (req, res) => {
  const { circle_id, title, scope, exam_date, exam_time, notes } = req.body || {};
  if (!title || !scope || !exam_date) {
    return res.status(400).json({ error: 'يرجى تعبئة عنوان الاختبار والنطاق والتاريخ' });
  }
  const result = db
    .prepare(
      `INSERT INTO exams (circle_id, title, scope, exam_date, exam_time, max_score, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      circle_id ? Number(circle_id) : null,
      String(title).trim(),
      scope,
      exam_date,
      exam_time || '4:30 م',
      EXAM_TOTAL,
      notes || '',
      req.user.id
    );

  // Notify students/parents in circle
  const targetStudents = circle_id
    ? db.prepare(`SELECT id FROM students WHERE circle_id = ?`).all(Number(circle_id))
    : db.prepare(`SELECT id FROM students`).all();
  targetStudents.forEach((s) =>
    notifyStudentAndParent(
      s.id,
      `موعد اختبار جديد: ${title}`,
      `النطاق: ${scope} — التاريخ: ${exam_date} الساعة ${exam_time || '4:30 م'}.`,
      'exam',
      { dedupeKey: `exam:${result.lastInsertRowid}:scheduled`, eventType: 'exam_scheduled', notifyGuardianWithoutAccount: true }
    )
  );
  notifyTeachers(`موعد اختبار جديد: ${title}`,
    `النطاق: ${scope} — التاريخ: ${exam_date} الساعة ${exam_time || '4:30 م'}.`,
    { category: 'exam', eventType: 'exam_scheduled', dedupeKey: `exam:${result.lastInsertRowid}:teachers`, excludeUserId: req.user.id });

  res.status(201).json(db.prepare(`SELECT * FROM exams WHERE id = ?`).get(Number(result.lastInsertRowid)));
});

router.post('/exams/:id/results', requireAuth, requireRole('teacher'), (req, res) => {
  const examId = Number(req.params.id);
  const exam = db.prepare(`SELECT * FROM exams WHERE id = ?`).get(examId);
  if (!exam) return res.status(404).json({ error: 'الاختبار غير موجود' });
  const { student_id, feedback } = req.body || {};
  const marks = EXAM_PARTS.map((part) => {
    const raw = req.body?.[part];
    return raw === undefined || raw === null || String(raw).trim() === '' ? NaN : Number(raw);
  });
  if (!student_id || !marks.every((m) => m >= 0 && m <= 100)) {
    return res.status(400).json({ error: 'يرجى اختيار الطالب وإدخال الدرجات الأربع (كل درجة من 0 إلى 100)' });
  }
  const numScore = marks.reduce((sum, m) => sum + m, 0);
  const grade = scoreToGradeLabel(numScore, EXAM_TOTAL);
  const previousResult = db.prepare(`SELECT * FROM exam_results WHERE exam_id = ? AND student_id = ?`).get(examId, Number(student_id));
  const resultChanged = previousResult && (
    Number(previousResult.score) !== numScore ||
    EXAM_PARTS.some((part, index) => Number(previousResult[part]) !== marks[index]) ||
    String(previousResult.feedback || '') !== String(feedback || '')
  );
  db.prepare(
    `INSERT INTO exam_results (exam_id, student_id, score, grade, feedback, hifz, tilawah, ahkam, discipline)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(exam_id, student_id) DO UPDATE SET
       score = excluded.score, grade = excluded.grade, feedback = excluded.feedback,
       hifz = excluded.hifz, tilawah = excluded.tilawah, ahkam = excluded.ahkam,
       discipline = excluded.discipline, recorded_at = datetime('now')`
  ).run(examId, Number(student_id), numScore, grade, feedback || '', ...marks);

  db.prepare(`UPDATE exams SET status = 'completed' WHERE id = ?`).run(examId);
  if (numScore >= EXAM_TOTAL * 0.85 && !(previousResult && Number(previousResult.score) >= EXAM_TOTAL * 0.85)) {
    db.prepare(`UPDATE students SET points = points + 20 WHERE id = ?`).run(Number(student_id));
  }
  if (!previousResult || resultChanged) {
    const version = hashPayload({ marks, feedback: feedback || '' }).slice(0, 12);
    const studentRow = db.prepare(`SELECT full_name FROM students WHERE id = ?`).get(Number(student_id));
    notifyStudentAndParent(
      Number(student_id),
      `${resultChanged ? 'تصحيح: ' : ''}نتيجة ${exam.title} — ${studentRow?.full_name || ''}`,
      `الحفظ: ${marks[0]}، التلاوة: ${marks[1]}، الأحكام: ${marks[2]}، الانضباط: ${marks[3]}. المجموع: ${numScore} من ${EXAM_TOTAL}. النتيجة: ${grade}.${feedback ? ` ملاحظات: ${feedback}` : ''}`,
      'exam',
      { dedupeKey: `exam-result:${examId}:${student_id}:${version}`, eventType: resultChanged ? 'exam_result_correction' : 'exam_result', isCorrection: Boolean(resultChanged), notifyGuardianWithoutAccount: true }
    );
  }
  res.json({ ok: true, grade, total: numScore });
});

router.delete('/exams/:id', requireAuth, requireRole('teacher'), (req, res) => {
  db.prepare(`DELETE FROM exams WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

// ==========================================
// CERTIFICATES (شهادات التقدير)
// ==========================================

router.get('/certificates', requireAuth, (req, res) => {
  const ids = getAccessibleStudentIds(req.user);
  const { sql: idsSql, params: idsParams } = inClause(ids);
  const rows = db
    .prepare(
      `SELECT cert.*, s.full_name AS student_name
       FROM certificates cert
       JOIN students s ON s.id = cert.student_id
       WHERE cert.student_id IN ${idsSql}
       ORDER BY cert.issued_date DESC, cert.id DESC`
    )
    .all(...idsParams);
  res.json(rows);
});

router.post('/certificates', requireAuth, requireRole('teacher'), (req, res) => {
  const { student_id, title, reason, surah_or_juz, issued_date } = req.body || {};
  if (!student_id || !title || !reason) {
    return res.status(400).json({ error: 'يرجى تحديد الطالب وعنوان الشهادة وسبب التكريم' });
  }
  const student = db
    .prepare(
      `SELECT s.*, c.name AS circle_name FROM students s LEFT JOIN circles c ON c.id = s.circle_id WHERE s.id = ?`
    )
    .get(Number(student_id));
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });

  const result = db
    .prepare(
      `INSERT INTO certificates (student_id, title, reason, surah_or_juz, issued_date, issued_by, teacher_name, circle_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      student.id,
      String(title).trim(),
      String(reason).trim(),
      surah_or_juz || `${student.total_juz_memorized} جزء`,
      issued_date || getToday(),
      req.user.id,
      req.user.name,
      student.circle_name || 'حلقة القرآن الكريم'
    );
  db.prepare(`UPDATE students SET points = points + 25 WHERE id = ?`).run(student.id);

  notifyStudentAndParent(
    student.id,
    'شهادة تقدير جديدة! 🏅',
    `حصل ${student.full_name} على "${title}".`,
    'certificate',
    { dedupeKey: `certificate:${result.lastInsertRowid}`, eventType: 'certificate', notifyGuardianWithoutAccount: true }
  );

  const created = db
    .prepare(`SELECT cert.*, s.full_name AS student_name FROM certificates cert JOIN students s ON s.id = cert.student_id WHERE cert.id = ?`)
    .get(Number(result.lastInsertRowid));
  res.status(201).json(created);
});

router.delete('/certificates/:id', requireAuth, requireRole('teacher'), (req, res) => {
  db.prepare(`DELETE FROM certificates WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

// ==========================================
// REPORTS & ANALYTICS (التقارير والإحصائيات)
// ==========================================

router.get('/reports/overview', requireAuth, (req, res) => {
  const ids = getAccessibleStudentIds(req.user);
  const { sql: idsSql, params: idsParams } = inClause(ids);

  const attendanceByDay = db
    .prepare(
      `SELECT date,
              SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) AS present,
              SUM(CASE WHEN status = 'late' THEN 1 ELSE 0 END) AS late,
              SUM(CASE WHEN status = 'excused' THEN 1 ELSE 0 END) AS excused,
              SUM(CASE WHEN status = 'absent' THEN 1 ELSE 0 END) AS absent
       FROM attendance
       WHERE student_id IN ${idsSql}
       GROUP BY date
       ORDER BY date DESC
       LIMIT 7`
    )
    .all(...idsParams)
    .reverse();

  const gradeDistribution = db
    .prepare(
      `SELECT grade, COUNT(*) AS cnt
       FROM recitations
       WHERE student_id IN ${idsSql}
       GROUP BY grade`
    )
    .all(...idsParams);

  const topStudents = db
    .prepare(
      `SELECT s.id, s.full_name, s.level, s.total_juz_memorized, s.points, s.current_surah, c.name AS circle_name,
              (SELECT ROUND(AVG(r.score)) FROM recitations r WHERE r.student_id = s.id) AS avg_score,
              (SELECT ROUND(100.0 * SUM(CASE WHEN a.status IN ('present','late') THEN 1 ELSE 0 END) / NULLIF(COUNT(*),0))
               FROM attendance a WHERE a.student_id = s.id) AS attendance_rate
       FROM students s
       LEFT JOIN circles c ON c.id = s.circle_id
       WHERE s.id IN ${idsSql}
       ORDER BY s.points DESC, s.total_juz_memorized DESC
       LIMIT 10`
    )
    .all(...idsParams);

  const circlesPerformance = db
    .prepare(
      `SELECT c.id, c.name, c.level,
              COUNT(DISTINCT s.id) AS student_count,
              ROUND(AVG(s.total_juz_memorized), 1) AS avg_juz,
              (SELECT ROUND(AVG(r.score)) FROM recitations r WHERE r.circle_id = c.id) AS avg_score,
              (SELECT ROUND(100.0 * SUM(CASE WHEN a.status IN ('present','late') THEN 1 ELSE 0 END) / NULLIF(COUNT(*),0))
               FROM attendance a WHERE a.circle_id = c.id) AS attendance_rate
       FROM circles c
       LEFT JOIN students s ON s.circle_id = c.id
       GROUP BY c.id
       ORDER BY c.id ASC`
    )
    .all();

  const recitationByType = db
    .prepare(
      `SELECT type, COUNT(*) AS cnt FROM recitations WHERE student_id IN ${idsSql} GROUP BY type`
    )
    .all(...idsParams);

  res.json({
    attendanceByDay,
    gradeDistribution,
    topStudents,
    circlesPerformance,
    recitationByType,
  });
});

// ==========================================
// MONTHLY REPORT (التقرير الشهري للحلقة)
// ==========================================

// ما يمكن تعبئته تلقائياً من سجلات الشهر؛ والباقي يكتبه المعلم ويُحفظ كما هو.
function monthlyRow(student, month) {
  const from = `${month}-01`;
  const to = `${month}-31`;
  const plans = db
    .prepare(`SELECT * FROM plans WHERE student_id = ? AND start_date <= ? AND end_date >= ? ORDER BY start_date, id`)
    .all(student.id, to, from);
  const recs = db
    .prepare(`SELECT * FROM recitations WHERE student_id = ? AND date BETWEEN ? AND ? ORDER BY date, id`)
    .all(student.id, from, to);
  const absences = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM attendance WHERE student_id = ? AND date BETWEEN ? AND ? AND status IN ('absent', 'excused')`
    )
    .get(student.id, from, to).cnt;
  const attendanceDays = db
    .prepare(`SELECT COUNT(*) AS cnt FROM attendance WHERE student_id = ? AND date BETWEEN ? AND ?`)
    .get(student.id, from, to).cnt;
  // متوسط كل درجة لاختبارات الشهر؛ والنتائج القديمة (درجة واحدة) تملأ خانة الحفظ كما كانت.
  const marks = db
    .prepare(
      `SELECT ROUND(AVG(r.hifz), 1) AS hifz, ROUND(AVG(r.tilawah), 1) AS tilawah,
              ROUND(AVG(r.ahkam), 1) AS ahkam, ROUND(AVG(r.discipline), 1) AS discipline,
              ROUND(AVG(CASE WHEN r.hifz IS NULL AND e.max_score > 0 THEN 100.0 * r.score / e.max_score END)) AS legacy
       FROM exam_results r JOIN exams e ON e.id = r.exam_id
       WHERE r.student_id = ? AND e.exam_date BETWEEN ? AND ?`
    )
    .get(student.id, from, to);
  const mark = (v) => (v === null ? '' : String(v));

  const hifzPlans = plans.filter((p) => p.type === 'hifz');
  const hifz = recs.filter((r) => r.type === 'hifz');
  const review = recs.filter((r) => r.type.startsWith('revision'));
  const range = (list) => {
    const names = [...new Set(list.map((r) => r.surah_name))];
    return names.length > 1 ? `${names[0]} الى ${names[names.length - 1]}` : names[0] || '';
  };
  return {
    id: student.id,
    name: student.full_name,
    values: {
      planFrom: hifzPlans[0]?.surah_from || '',
      planTo: hifzPlans[hifzPlans.length - 1]?.surah_to || '',
      planReview: plans.filter((p) => p.type === 'revision').map((p) => `${p.surah_from} الى ${p.surah_to}`).join('، '),
      doneFrom: hifz.length ? `${hifz[0].surah_name} - ${hifz[0].ayah_from}` : '',
      doneTo: hifz.length ? `${hifz[hifz.length - 1].surah_name} - ${hifz[hifz.length - 1].ayah_to}` : '',
      doneReview: range(review),
      absences: attendanceDays ? String(absences) : '',
      examHifz: mark(marks.hifz ?? marks.legacy),
      examTilawah: mark(marks.tilawah),
      examAhkam: mark(marks.ahkam),
      examDiscipline: mark(marks.discipline),
    },
  };
}

// صفوف جدولي الدروس والأنشطة في التقرير؛ أرقام المفاتيح هي ترتيب الأعمدة في الجدول.
function monthlyPlans(circleId, month) {
  const rows = db
    .prepare(
      `SELECT * FROM schedule_plans
       WHERE (circle_id = ? OR circle_id IS NULL) AND date BETWEEN ? AND ?
       ORDER BY id`
    )
    .all(circleId, `${month}-01`, `${month}-31`);
  const executed = (p) =>
    p.status === 'done'
      ? [new Date(`${p.date}T12:00:00Z`).toLocaleDateString('ar-EG', { weekday: 'long', timeZone: 'UTC' }), p.date]
      : ['', ''];
  const reason = (p) => (['postponed', 'cancelled'].includes(p.status) ? p.notes || '' : '');
  return {
    lessons: rows
      .filter((p) => p.kind === 'lesson')
      .map((p) => {
        const [day, date] = executed(p);
        return { id: p.id, cells: { 0: p.title, 1: day, 2: date, 3: reason(p) } };
      }),
    activities: rows
      .filter((p) => p.kind === 'activity')
      .map((p) => {
        const [day, date] = executed(p);
        const count = p.status === 'done' ? String(p.participants_count ?? '') : '';
        return { id: p.id, cells: { 4: p.title, 5: day, 6: date, 8: count, 9: reason(p) } };
      }),
  };
}

router.get('/monthly-report', requireAuth, requireRole('teacher'), (req, res) => {
  const month = String(req.query.month || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ error: 'الشهر غير صحيح' });
  const circle = db
    .prepare(`SELECT c.*, u.name AS teacher_name FROM circles c LEFT JOIN users u ON u.id = c.teacher_id WHERE c.id = ?`)
    .get(Number(req.query.circle_id));
  if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });
  const students = db.prepare(`SELECT id, full_name FROM students WHERE circle_id = ? ORDER BY id`).all(circle.id);
  const saved = db.prepare(`SELECT data FROM monthly_reports WHERE circle_id = ? AND month = ?`).get(circle.id, month);
  res.json({
    circle,
    students: students.map((s) => monthlyRow(s, month)),
    saved: saved ? JSON.parse(saved.data) : {},
    plans: monthlyPlans(circle.id, month),
  });
});

router.put('/monthly-report', requireAuth, requireRole('teacher'), (req, res) => {
  const { circle_id, month, data } = req.body || {};
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month)) || !data || typeof data !== 'object') {
    return res.status(400).json({ error: 'بيانات التقرير غير صحيحة' });
  }
  if (!db.prepare(`SELECT id FROM circles WHERE id = ?`).get(Number(circle_id))) {
    return res.status(404).json({ error: 'الحلقة غير موجودة' });
  }
  const previousReport = db.prepare(`SELECT data FROM monthly_reports WHERE circle_id = ? AND month = ?`)
    .get(Number(circle_id), month);
  const reportHash = hashPayload(data);
  const reportChanged = previousReport && hashPayload(JSON.parse(previousReport.data || '{}')) !== reportHash;
  db.prepare(
    `INSERT INTO monthly_reports (circle_id, month, data) VALUES (?, ?, ?)
     ON CONFLICT(circle_id, month) DO UPDATE SET data = excluded.data, updated_at = datetime('now')`
  ).run(Number(circle_id), month, JSON.stringify(data));
  if (!previousReport || reportChanged) {
    const circle = db.prepare(`SELECT name FROM circles WHERE id = ?`).get(Number(circle_id));
    const pdfTemplate = process.env.WHATSAPP_REPORT_PDF_URL_TEMPLATE || '';
    const students = db.prepare(`SELECT id, full_name FROM students WHERE circle_id = ?`).all(Number(circle_id));
    students.forEach((student) => {
      const documentUrl = pdfTemplate
        ? pdfTemplate.replaceAll('{student_id}', String(student.id)).replaceAll('{month}', month).replaceAll('{circle_id}', String(circle_id))
        : '';
      const version = reportHash.slice(0, 12);
      notifyStudent(
        student.id,
        reportChanged ? 'تصحيح: تحديث تقريرك الشهري' : 'تم تحديث مستوى تقدمك للشهر',
        `تم ${reportChanged ? 'تصحيح' : 'إصدار'} تقرير شهر ${month} لحلقة ${circle?.name || ''}. يمكنك الاطلاع على مستوى الحفظ والمراجعة والالتزام.`,
        'report',
        { dedupeKey: `monthly:${circle_id}:${month}:${version}:student:${student.id}`, eventType: reportChanged ? 'report_correction' : 'report', isCorrection: Boolean(reportChanged), documentUrl }
      );
      notifyParent(
        student.id,
        reportChanged ? `تصحيح: التقرير الشهري الخاص بـ ${student.full_name}` : `تم إصدار التقرير الشهري الخاص بـ ${student.full_name}`,
        `تم ${reportChanged ? 'تصحيح' : 'إصدار'} تقرير شهر ${month} لحلقة ${circle?.name || ''}، ويمكنكم الاطلاع على مستوى ابنكم خلال الشهر.`,
        'report',
        { dedupeKey: `monthly:${circle_id}:${month}:${version}:parent:${student.id}`, eventType: reportChanged ? 'report_correction' : 'report', isCorrection: Boolean(reportChanged), notifyGuardianWithoutAccount: true, documentUrl }
      );
    });
    notifyAdministration(reportChanged ? 'تصحيح تقرير شهري' : 'تم رفع تقرير شهري',
      `تم ${reportChanged ? 'تصحيح' : 'رفع'} تقرير شهر ${month} لحلقة ${circle?.name || circle_id}.`,
      { category: 'report', dedupeKey: `monthly-admin:${circle_id}:${month}:${reportHash.slice(0, 12)}`, eventType: 'report_submitted', excludeUserId: req.user.id });
  }
  res.json({ ok: true, correction: Boolean(reportChanged) });
});

// ==========================================
// MESSAGES (التواصل مع ولي الأمر)
// ==========================================

router.get('/messages', requireAuth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT m.*,
              su.name AS sender_name, su.role AS sender_role,
              ru.name AS recipient_name, ru.role AS recipient_role,
              s.full_name AS student_name
       FROM messages m
       JOIN users su ON su.id = m.sender_id
       JOIN users ru ON ru.id = m.recipient_id
       LEFT JOIN students s ON s.id = m.student_id
       WHERE m.sender_id = ? OR m.recipient_id = ?
       ORDER BY m.created_at DESC, m.id DESC`
    )
    .all(req.user.id, req.user.id);
  res.json(rows);
});

router.post('/messages', requireAuth, (req, res) => {
  const { recipient_id, student_id, subject, body } = req.body || {};
  if (!recipient_id || !body) {
    return res.status(400).json({ error: 'يرجى تحديد المستلم وكتابة نص الرسالة' });
  }
  const recipient = db.prepare(`SELECT id, name FROM users WHERE id = ?`).get(Number(recipient_id));
  if (!recipient) return res.status(404).json({ error: 'المستلم غير موجود' });

  const result = db
    .prepare(
      `INSERT INTO messages (sender_id, recipient_id, student_id, subject, body) VALUES (?, ?, ?, ?, ?)`
    )
    .run(
      req.user.id,
      recipient.id,
      student_id ? Number(student_id) : null,
      String(subject || 'رسالة جديدة').trim(),
      String(body).trim()
    );
  createNotification(
    recipient.id,
    `رسالة جديدة من ${req.user.name}`,
    String(body).trim().slice(0, 120),
    'message'
  );
  const created = db
    .prepare(
      `SELECT m.*, su.name AS sender_name, su.role AS sender_role, ru.name AS recipient_name, s.full_name AS student_name
       FROM messages m
       JOIN users su ON su.id = m.sender_id
       JOIN users ru ON ru.id = m.recipient_id
       LEFT JOIN students s ON s.id = m.student_id
       WHERE m.id = ?`
    )
    .get(Number(result.lastInsertRowid));
  res.status(201).json(created);
});

router.post('/messages/:id/read', requireAuth, (req, res) => {
  db.prepare(`UPDATE messages SET is_read = 1 WHERE id = ? AND recipient_id = ?`).run(
    req.params.id,
    req.user.id
  );
  res.json({ ok: true });
});

// ==========================================
// CONVERSATIONS (المحادثات المتكاملة)
// ==========================================

function canCommunicate(user, recipientId) {
  if (!recipientId || recipientId === user.id) return false;
  const recipient = db.prepare(`SELECT id, role, blocked, privacy_who_can_chat FROM users WHERE id = ?`).get(recipientId);
  if (!recipient) return false;
  if (recipient.blocked) return false;
  if (recipient.privacy_who_can_chat === 'nobody') return false;

  if (user.role === 'teacher') {
    if (recipient.role === 'teacher') return true;
    if (recipient.role === 'parent') {
      return Boolean(db.prepare(`
        SELECT 1 FROM students s JOIN circles c ON c.id = s.circle_id
        WHERE s.parent_id = ? AND c.teacher_id = ? LIMIT 1
      `).get(recipientId, user.id));
    }
    if (recipient.role === 'student') {
      return Boolean(db.prepare(`
        SELECT 1 FROM students s JOIN circles c ON c.id = s.circle_id
        WHERE s.user_id = ? AND c.teacher_id = ? LIMIT 1
      `).get(recipientId, user.id));
    }
  }

  if (user.role === 'parent') {
    if (recipient.role === 'teacher') {
      return Boolean(db.prepare(`
        SELECT 1 FROM students s JOIN circles c ON c.id = s.circle_id
        WHERE s.parent_id = ? AND c.teacher_id = ? LIMIT 1
      `).get(user.id, recipientId));
    }
  }

  if (user.role === 'student') {
    if (recipient.role === 'teacher') {
      return Boolean(db.prepare(`
        SELECT 1 FROM students s JOIN circles c ON c.id = s.circle_id
        WHERE s.user_id = ? AND c.teacher_id = ? LIMIT 1
      `).get(user.id, recipientId));
    }
  }

  return false;
}

function isConversationMember(conversationId, userId) {
  return Boolean(db.prepare(
    `SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?`
  ).get(conversationId, userId));
}

router.get('/conversations', requireAuth, (req, res) => {
  const search = String(req.query.q || '').trim();
  const tab = String(req.query.tab || 'all');
  let rows = db.prepare(`
    SELECT c.*, cm.is_pinned, cm.is_muted, cm.is_archived, cm.is_favorite,
      cm.last_read_message_id, cm.scroll_message_id,
      (SELECT COUNT(*) FROM conversation_messages cmg
       WHERE cmg.conversation_id = c.id
         AND cmg.sender_id <> ?
         AND cmg.id > cm.last_read_message_id) AS unread_count,
      (SELECT cmg.body FROM conversation_messages cmg
       WHERE cmg.conversation_id = c.id
       ORDER BY cmg.id DESC LIMIT 1) AS last_message,
      (SELECT cmg.created_at FROM conversation_messages cmg
       WHERE cmg.conversation_id = c.id
       ORDER BY cmg.id DESC LIMIT 1) AS last_message_at,
      (SELECT u.name FROM conversation_messages cmg
       JOIN users u ON u.id = cmg.sender_id
       WHERE cmg.conversation_id = c.id
       ORDER BY cmg.id DESC LIMIT 1) AS last_sender_name
    FROM conversations c
    JOIN conversation_members cm ON cm.conversation_id = c.id
    WHERE cm.user_id = ?
    ORDER BY cm.is_pinned DESC, c.updated_at DESC, c.id DESC
  `).all(req.user.id, req.user.id);

  rows = rows.map((conversation) => {
    let title = conversation.title;
    if (conversation.type === 'direct') {
      const other = db.prepare(`
        SELECT u.id, u.name, u.role
        FROM conversation_members member
        JOIN users u ON u.id = member.user_id
        WHERE member.conversation_id = ? AND member.user_id <> ?
        LIMIT 1
      `).get(conversation.id, req.user.id);
      title = other?.name || title || 'محادثة خاصة';
      conversation.other_user = other || null;
    }
    conversation.title = title;
    return conversation;
  });

  if (tab === 'unread') {
    rows = rows.filter((row) => Number(row.unread_count) > 0 && !row.is_archived);
  } else if (tab === 'favorite') {
    rows = rows.filter((row) => row.is_favorite && !row.is_archived);
  } else if (tab === 'groups') {
    rows = rows.filter((row) => row.type === 'group' && !row.is_archived);
  } else if (tab === 'archived') {
    rows = rows.filter((row) => row.is_archived);
  } else {
    rows = rows.filter((row) => !row.is_archived);
  }

  if (search) {
    const term = search.toLowerCase();
    rows = rows.filter((row) =>
      String(row.title || '').toLowerCase().includes(term) ||
      String(row.last_message || '').toLowerCase().includes(term)
    );
  }
  res.json(rows);
});

router.post('/conversations', requireAuth, (req, res) => {
  const recipientId = req.body?.recipient_id ? Number(req.body.recipient_id) : null;
  const recipientIds = Array.isArray(req.body?.recipient_ids)
    ? req.body.recipient_ids.map(Number).filter(Boolean)
    : [];
  const type = req.body?.type === 'group' ? 'group' : 'direct';

  if (type === 'direct') {
    if (!recipientId) return res.status(400).json({ error: 'يرجى تحديد جهة الاتصال' });
    if (!canCommunicate(req.user, recipientId)) {
      return res.status(403).json({ error: 'غير مصرح بالتواصل مع هذا المستخدم' });
    }
    const existing = db.prepare(`
      SELECT c.id FROM conversations c
      JOIN conversation_members a ON a.conversation_id = c.id
      JOIN conversation_members b ON b.conversation_id = c.id
      WHERE c.type = 'direct' AND a.user_id = ? AND b.user_id = ?
      LIMIT 1
    `).get(req.user.id, recipientId);
    if (existing) return res.status(200).json(db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(existing.id));

    const result = db.prepare(`
      INSERT INTO conversations (type, title, student_id, circle_id, created_by)
      VALUES ('direct', '', ?, ?, ?)
    `).run(
      req.body?.student_id ? Number(req.body.student_id) : null,
      req.body?.circle_id ? Number(req.body.circle_id) : null,
      req.user.id
    );
    const conversationId = Number(result.lastInsertRowid);
    const addMember = db.prepare(`
      INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)
    `);
    addMember.run(conversationId, req.user.id);
    addMember.run(conversationId, recipientId);
    return res.status(201).json(db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(conversationId));
  }

  if (req.user.role !== 'teacher') {
    return res.status(403).json({ error: 'إنشاء محادثات جماعية متاح للإدارة والمعلمين المصرح لهم فقط' });
  }
  const circleId = req.body?.circle_id ? Number(req.body.circle_id) : null;
  if (!circleId) return res.status(400).json({ error: 'يرجى تحديد الحلقة للمحادثة الجماعية' });
  const circle = db.prepare(`SELECT id FROM circles WHERE id = ? AND teacher_id = ?`).get(circleId, req.user.id);
  if (!circle) return res.status(403).json({ error: 'غير مصرح بإدارة محادثة هذه الحلقة' });

  const result = db.prepare(`
    INSERT INTO conversations (type, title, circle_id, created_by)
    VALUES ('group', ?, ?, ?)
  `).run(String(req.body?.title || 'محادثة الحلقة').trim(), circleId, req.user.id);
  const conversationId = Number(result.lastInsertRowid);
  const addMember = db.prepare(`
    INSERT OR IGNORE INTO conversation_members (conversation_id, user_id) VALUES (?, ?)
  `);
  db.prepare(`
    INSERT INTO conversation_members (conversation_id, user_id, role)
    VALUES (?, ?, 'admin')
  `).run(conversationId, req.user.id);
  const memberIds = recipientIds.length
    ? recipientIds
    : db.prepare(`
        SELECT DISTINCT user_id FROM (
          SELECT parent_id AS user_id FROM students WHERE circle_id = ? AND parent_id IS NOT NULL
          UNION
          SELECT user_id FROM students WHERE circle_id = ? AND user_id IS NOT NULL
        )
      `).all(circleId, circleId).map((row) => row.user_id);
  memberIds.forEach((memberId) => {
    if (canCommunicate(req.user, memberId)) addMember.run(conversationId, memberId);
  });
  res.status(201).json(db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(conversationId));
});

router.get('/conversations/:id/messages', requireAuth, (req, res) => {
  const conversationId = Number(req.params.id);
  if (!isConversationMember(conversationId, req.user.id)) {
    return res.status(404).json({ error: 'المحادثة غير موجودة أو غير متاحة لك' });
  }

  db.prepare(`
    UPDATE conversation_messages
    SET delivered_at = COALESCE(delivered_at, datetime('now'))
    WHERE conversation_id = ? AND sender_id <> ? AND delivered_at IS NULL
  `).run(conversationId, req.user.id);

  const privacy = db.prepare(`SELECT privacy_read_receipts FROM users WHERE id = ?`).get(req.user.id);
  if (!privacy || privacy.privacy_read_receipts) {
    db.prepare(`
      UPDATE conversation_messages
      SET read_at = COALESCE(read_at, datetime('now'))
      WHERE conversation_id = ? AND sender_id <> ? AND read_at IS NULL
    `).run(conversationId, req.user.id);
  }

  const last = db.prepare(`
    SELECT id FROM conversation_messages
    WHERE conversation_id = ? ORDER BY id DESC LIMIT 1
  `).get(conversationId);
  if (last) {
    db.prepare(`
      UPDATE conversation_members SET last_read_message_id = ?
      WHERE conversation_id = ? AND user_id = ?
    `).run(last.id, conversationId, req.user.id);
  }

  const beforeId = req.query.before_id ? Number(req.query.before_id) : null;
  const limit = Math.min(100, Math.max(20, Number(req.query.limit) || 50));
  const messageWhere = beforeId
    ? 'WHERE m.conversation_id = ? AND m.id < ?'
    : 'WHERE m.conversation_id = ?';
  const messageParams = beforeId ? [conversationId, beforeId, limit] : [conversationId, limit];
  const messages = db.prepare(`
    SELECT m.*,
      u.name AS sender_name, u.role AS sender_role,
      reply.id AS reply_id, reply.body AS reply_body,
      reply_sender.name AS reply_sender_name
    FROM conversation_messages m
    JOIN users u ON u.id = m.sender_id
    LEFT JOIN conversation_messages reply ON reply.id = m.reply_to_id
    LEFT JOIN users reply_sender ON reply_sender.id = reply.sender_id
    ${messageWhere}
    ORDER BY m.id DESC
    LIMIT ?
  `).all(...messageParams).reverse();

  const typing = db.prepare(`
    SELECT u.id, u.name
    FROM conversation_typing t
    JOIN users u ON u.id = t.user_id
    WHERE t.conversation_id = ? AND t.user_id <> ? AND t.updated_at >= datetime('now', '-8 seconds')
  `).all(conversationId, req.user.id);

  res.json({ messages, typing });
});

router.post('/conversations/:id/messages', requireAuth, (req, res) => {
  const conversationId = Number(req.params.id);
  if (!isConversationMember(conversationId, req.user.id)) {
    return res.status(404).json({ error: 'المحادثة غير موجودة أو غير متاحة لك' });
  }
  const body = String(req.body?.body || '').trim();
  if (!body) return res.status(400).json({ error: 'يرجى كتابة نص الرسالة' });
  if (body.length > 5000) return res.status(400).json({ error: 'الرسالة طويلة جداً' });

  const clientId = String(req.body?.client_id || '').trim();
  if (clientId) {
    const existing = db.prepare(`
      SELECT * FROM conversation_messages WHERE client_id = ?
    `).get(clientId);
    if (existing) return res.status(200).json(existing);
  }

  const replyToId = req.body?.reply_to_id ? Number(req.body.reply_to_id) : null;
  if (replyToId) {
    const reply = db.prepare(`
      SELECT id FROM conversation_messages WHERE id = ? AND conversation_id = ?
    `).get(replyToId, conversationId);
    if (!reply) return res.status(400).json({ error: 'الرسالة المراد الرد عليها غير موجودة في هذه المحادثة' });
  }

  const result = db.prepare(`
    INSERT INTO conversation_messages
      (conversation_id, sender_id, body, reply_to_id, client_id)
    VALUES (?, ?, ?, ?, ?)
  `).run(conversationId, req.user.id, body, replyToId, clientId || null);
  db.prepare(`
    UPDATE conversations SET updated_at = datetime('now') WHERE id = ?
  `).run(conversationId);

  db.prepare(`
    UPDATE conversation_members SET last_read_message_id = ?
    WHERE conversation_id = ? AND user_id = ?
  `).run(Number(result.lastInsertRowid), conversationId, req.user.id);

  const recipients = db.prepare(`
    SELECT u.id FROM conversation_members cm
    JOIN users u ON u.id = cm.user_id
    WHERE cm.conversation_id = ? AND cm.user_id <> ? AND cm.is_muted = 0
  `).all(conversationId, req.user.id);
  recipients.forEach((recipient) => {
    createNotification(
      recipient.id,
      `رسالة جديدة من ${req.user.name}`,
      body.slice(0, 120),
      'message',
      { dedupeKey: `chat:${Number(result.lastInsertRowid)}:${recipient.id}` }
    );
  });

  const created = db.prepare(`
    SELECT m.*, u.name AS sender_name, u.role AS sender_role
    FROM conversation_messages m
    JOIN users u ON u.id = m.sender_id
    WHERE m.id = ?
  `).get(Number(result.lastInsertRowid));
  res.status(201).json(created);
});

router.post('/conversations/:id/read', requireAuth, (req, res) => {
  const conversationId = Number(req.params.id);
  if (!isConversationMember(conversationId, req.user.id)) {
    return res.status(404).json({ error: 'المحادثة غير موجودة أو غير متاحة لك' });
  }
  db.prepare(`
    UPDATE conversation_messages
    SET delivered_at = COALESCE(delivered_at, datetime('now'))
    WHERE conversation_id = ? AND sender_id <> ?
  `).run(conversationId, req.user.id);
  const privacy = db.prepare(`SELECT privacy_read_receipts FROM users WHERE id = ?`).get(req.user.id);
  if (!privacy || privacy.privacy_read_receipts) {
    db.prepare(`
      UPDATE conversation_messages
      SET read_at = COALESCE(read_at, datetime('now'))
      WHERE conversation_id = ? AND sender_id <> ?
    `).run(conversationId, req.user.id);
  }
  const last = db.prepare(`
    SELECT id FROM conversation_messages
    WHERE conversation_id = ? ORDER BY id DESC LIMIT 1
  `).get(conversationId);
  if (last) {
    db.prepare(`
      UPDATE conversation_members SET last_read_message_id = ?
      WHERE conversation_id = ? AND user_id = ?
    `).run(last.id, conversationId, req.user.id);
  }
  res.json({ ok: true });
});

router.put('/conversations/:id/preferences', requireAuth, (req, res) => {
  const conversationId = Number(req.params.id);
  if (!isConversationMember(conversationId, req.user.id)) {
    return res.status(404).json({ error: 'المحادثة غير موجودة أو غير متاحة لك' });
  }
  if (req.body?.pinned !== undefined) {
    db.prepare(`
      UPDATE conversation_members SET is_pinned = ? WHERE conversation_id = ? AND user_id = ?
    `).run(req.body.pinned ? 1 : 0, conversationId, req.user.id);
  }
  if (req.body?.muted !== undefined) {
    db.prepare(`
      UPDATE conversation_members SET is_muted = ? WHERE conversation_id = ? AND user_id = ?
    `).run(req.body.muted ? 1 : 0, conversationId, req.user.id);
  }
  if (req.body?.archived !== undefined) {
    db.prepare(`
      UPDATE conversation_members SET is_archived = ? WHERE conversation_id = ? AND user_id = ?
    `).run(req.body.archived ? 1 : 0, conversationId, req.user.id);
  }
  if (req.body?.favorite !== undefined) {
    db.prepare(`
      UPDATE conversation_members SET is_favorite = ? WHERE conversation_id = ? AND user_id = ?
    `).run(req.body.favorite ? 1 : 0, conversationId, req.user.id);
  }
  if (req.body?.scroll_message_id !== undefined) {
    db.prepare(`
      UPDATE conversation_members SET scroll_message_id = ? WHERE conversation_id = ? AND user_id = ?
    `).run(Number(req.body.scroll_message_id) || 0, conversationId, req.user.id);
  }
  res.json({ ok: true });
});

router.post('/conversations/:id/typing', requireAuth, (req, res) => {
  const conversationId = Number(req.params.id);
  if (!isConversationMember(conversationId, req.user.id)) {
    return res.status(404).json({ error: 'المحادثة غير موجودة أو غير متاحة لك' });
  }
  db.prepare(`
    INSERT INTO conversation_typing (conversation_id, user_id, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(conversation_id, user_id) DO UPDATE SET updated_at = datetime('now')
  `).run(conversationId, req.user.id);
  res.json({ ok: true });
});

router.post('/conversation-messages/:id/delete', requireAuth, (req, res) => {
  const messageId = Number(req.params.id);
  const message = db.prepare(`
    SELECT m.* FROM conversation_messages m
    JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
    WHERE m.id = ? AND cm.user_id = ?
  `).get(messageId, req.user.id);
  if (!message) return res.status(404).json({ error: 'الرسالة غير متاحة لك' });
  const scope = String(req.body?.scope || 'me');
  if (scope === 'everyone' && message.sender_id !== req.user.id) {
    return res.status(403).json({ error: 'لا يمكنك حذف هذه الرسالة للجميع' });
  }
  if (scope === 'everyone') {
    db.prepare(`
      UPDATE conversation_messages SET deleted_at = datetime('now'), deleted_by = ?, body = ''
      WHERE id = ?
    `).run(req.user.id, messageId);
  } else {
    db.prepare(`
      UPDATE conversation_messages SET deleted_at = datetime('now'), deleted_by = ?
      WHERE id = ?
    `).run(req.user.id, messageId);
  }
  res.json({ ok: true });
});

router.post('/conversation-messages/:id/forward', requireAuth, (req, res) => {
  const messageId = Number(req.params.id);
  const conversationId = req.body?.conversation_id ? Number(req.body.conversation_id) : null;
  const message = db.prepare(`SELECT * FROM conversation_messages WHERE id = ?`).get(messageId);
  if (!message || message.deleted_at) return res.status(404).json({ error: 'الرسالة غير متاحة لإعادة التوجيه' });
  if (!conversationId || !isConversationMember(conversationId, req.user.id)) {
    return res.status(403).json({ error: 'المحادثة الوجهة غير متاحة لك' });
  }
  const clientId = `forward-${messageId}-${conversationId}-${req.user.id}-${Date.now()}`;
  const result = db.prepare(`
    INSERT INTO conversation_messages
      (conversation_id, sender_id, body, client_id, forwarded)
    VALUES (?, ?, ?, ?, 1)
  `).run(conversationId, req.user.id, message.body, clientId);
  db.prepare(`UPDATE conversations SET updated_at = datetime('now') WHERE id = ?`).run(conversationId);
  res.status(201).json({ ok: true, id: Number(result.lastInsertRowid) });
});

router.post('/conversation-messages/:id/pin', requireAuth, (req, res) => {
  const messageId = Number(req.params.id);
  const message = db.prepare(`
    SELECT m.* FROM conversation_messages m
    JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
    WHERE m.id = ? AND cm.user_id = ?
  `).get(messageId, req.user.id);
  if (!message) return res.status(404).json({ error: 'الرسالة غير متاحة لك' });
  db.prepare(`UPDATE conversation_messages SET is_pinned = ? WHERE id = ?`)
    .run(req.body?.pinned ? 1 : 0, messageId);
  res.json({ ok: true });
});

router.get('/chat-profile/:id', requireAuth, (req, res) => {
  const userId = Number(req.params.id);
  const profile = db.prepare(`
    SELECT id, name, email, role, phone, avatar_url,
           privacy_last_seen, privacy_read_receipts,
           privacy_who_can_chat, privacy_group_invites
    FROM users WHERE id = ? AND blocked = 0
  `).get(userId);
  if (!profile) return res.status(404).json({ error: 'المستخدم غير متاح' });

  let sharedCircle = null;
  if (req.user.role === 'teacher' && profile.role === 'parent') {
    sharedCircle = db.prepare(`
      SELECT c.id, c.name FROM circles c
      JOIN students s ON s.circle_id = c.id
      WHERE c.teacher_id = ? AND s.parent_id = ? LIMIT 1
    `).get(req.user.id, userId);
  } else if (req.user.role === 'parent' && profile.role === 'teacher') {
    sharedCircle = db.prepare(`
      SELECT c.id, c.name FROM circles c
      JOIN students s ON s.circle_id = c.id
      WHERE s.parent_id = ? AND c.teacher_id = ? LIMIT 1
    `).get(req.user.id, userId);
  } else if (req.user.role === 'student' && profile.role === 'teacher') {
    sharedCircle = db.prepare(`
      SELECT c.id, c.name FROM circles c
      JOIN students s ON s.circle_id = c.id
      WHERE s.user_id = ? AND c.teacher_id = ? LIMIT 1
    `).get(req.user.id, userId);
  } else if (req.user.role === 'teacher' && profile.role === 'student') {
    sharedCircle = db.prepare(`
      SELECT c.id, c.name FROM circles c
      JOIN students s ON s.circle_id = c.id
      WHERE c.teacher_id = ? AND s.user_id = ? LIMIT 1
    `).get(req.user.id, userId);
  }

  res.json({
    id: profile.id,
    name: profile.name,
    role: profile.role,
    avatar_url: profile.avatar_url || '',
    circle: sharedCircle,
    phone: req.user.role === 'teacher' || req.user.role === 'parent' ? profile.phone : '',
  });
});

router.put('/chat-privacy', requireAuth, (req, res) => {
  const allowed = {
    privacy_last_seen: ['everyone', 'contacts', 'nobody'],
  };
  if (req.body?.privacy_last_seen && allowed.privacy_last_seen.includes(req.body.privacy_last_seen)) {
    db.prepare(`UPDATE users SET privacy_last_seen = ? WHERE id = ?`)
      .run(req.body.privacy_last_seen, req.user.id);
  }
  if (req.body?.privacy_read_receipts !== undefined) {
    db.prepare(`UPDATE users SET privacy_read_receipts = ? WHERE id = ?`)
      .run(req.body.privacy_read_receipts ? 1 : 0, req.user.id);
  }
  if (req.body?.privacy_who_can_chat) {
    db.prepare(`UPDATE users SET privacy_who_can_chat = ? WHERE id = ?`)
      .run(String(req.body.privacy_who_can_chat), req.user.id);
  }
  if (req.body?.privacy_group_invites) {
    db.prepare(`UPDATE users SET privacy_group_invites = ? WHERE id = ?`)
      .run(String(req.body.privacy_group_invites), req.user.id);
  }
  res.json({ ok: true });
});

// ==========================================
// NOTIFICATIONS (الإشعارات)
// ==========================================

router.get('/center-whatsapp', requireAuth, (req, res) => {
  const setting = db
    .prepare(`SELECT * FROM center_whatsapp_settings WHERE id = 1`)
    .get();
  res.json({
    phone: setting?.phone || '',
    api_configured: whatsappApiConfigured(),
  });
});

router.put('/center-whatsapp', requireAuth, requireRole('teacher'), (req, res) => {
  const phone = String(req.body?.phone || '').replace(/\D/g, '');
  if (!phone) {
    return res.status(400).json({ error: 'يرجى إدخال رقم واتساب الإدارة بصيغة دولية' });
  }
  db.prepare(
    `INSERT INTO center_whatsapp_settings (id, phone, access_token_configured)
     VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       phone = excluded.phone,
       access_token_configured = excluded.access_token_configured,
       updated_at = datetime('now')`
  ).run(
    phone,
    whatsappApiConfigured() ? 1 : 0
  );
  res.json({ ok: true, phone });
});

router.get('/whatsapp-diagnostics', requireAuth, requireRole('teacher'), (_req, res) => {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  const settings = getNotificationSettings();
  const counts = db.prepare(`SELECT status, COUNT(*) AS count FROM whatsapp_deliveries GROUP BY status`).all();
  const lastFailure = db.prepare(
    `SELECT recipient_name, recipient_phone, recipient_role, event_type, category,
            error_message, provider_error_code, provider_error_subcode, failed_at, updated_at
     FROM whatsapp_deliveries WHERE status = 'failed'
     ORDER BY COALESCE(failed_at, updated_at) DESC, id DESC LIMIT 1`
  ).get() || null;
  const templates = {};
  ['followup','attendance','recitation','review','exam','plan','activity','report','certificate','admin','general','phone_verification']
    .forEach((category) => {
      templates[category] = Boolean(
        process.env[`WHATSAPP_TEMPLATE_${category.toUpperCase()}`] || process.env.WHATSAPP_TEMPLATE_NAME
      );
    });
  let databaseOk = true;
  try { db.prepare(`SELECT 1`).get(); } catch { databaseOk = false; }
  res.json({
    server_ok: true,
    database_ok: databaseOk,
    dry_run: process.env.WHATSAPP_DRY_RUN === '1',
    api_configured: whatsappApiConfigured(),
    provider: whatsappProvider(),
    free_provider_configured: Boolean(process.env.UM_API_KEY),
    phone_number_id_configured: Boolean(phoneNumberId),
    phone_number_id_suffix: phoneNumberId ? phoneNumberId.slice(-4) : '',
    access_token_configured: Boolean(process.env.WHATSAPP_ACCESS_TOKEN),
    webhook_verify_token_configured: Boolean(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN),
    api_version: process.env.WHATSAPP_API_VERSION || 'v22.0',
    sender_type: ['test', 'production'].includes(process.env.WHATSAPP_SENDER_TYPE) ? process.env.WHATSAPP_SENDER_TYPE : 'unknown',
    time_zone: notificationTimeZone(),
    default_country_code: process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || '967',
    templates_configured: templates,
    settings: {
      enabled: true,
      parent_enabled: true,
      student_enabled: true,
      teacher_enabled: true,
      admin_enabled: true,
      delivery_mode: 'instant',
      direct: true,
    },
    delivery_counts: counts,
    last_failure: lastFailure,
    production_note: whatsappProvider() === 'unlimited' ? 'المزود المجاني Unlimited Messaging يربط رقم واتساب كجهاز مرتبط، ويضيف سطرًا صغيرًا أسفل الرسائل النصية، وهو غير رسمي وقد يعرض الرقم للحظر عند الإساءة.' : 'إذا كان الرقم المرسل منه رقم اختبار من Meta فلن تصل الرسائل إلا إلى أرقام اختبار مسجلة. للإنتاج يلزم رقم واتساب أعمال حقيقي وقوالب معتمدة للرسائل التي تبدأها المنصة خارج نافذة 24 ساعة.',
  });
});

router.get('/whatsapp-deliveries' , requireAuth, requireRole('teacher'), (req, res) => {
  const status = String(req.query.status || '');
  const scope = String(req.query.scope || 'all');
  const rows = db
    .prepare(
      `SELECT w.*, COALESCE(NULLIF(w.recipient_name, ''), u.name) AS recipient_name,
              s.full_name AS student_name
       FROM whatsapp_deliveries w
       LEFT JOIN users u ON u.id = w.user_id
       LEFT JOIN students s ON s.id = w.student_id
       WHERE (? = '' OR w.status = ?)
       ORDER BY w.created_at DESC, w.id DESC
       LIMIT 1000`
    )
    .all(status, status);

  // Historical retries/duplicates remain stored, but the technical log shows
  // one row with a count instead of repeating the same message endlessly.
  const grouped = new Map();
  rows.forEach((row) => {
    const key = hashPayload({
      phone: row.recipient_phone,
      event: row.event_type || row.category || '',
      title: row.title,
      body: row.body,
      status: row.status,
      error: row.error_message || '',
    }).slice(0, 24);
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, { ...row, group_key: key, duplicate_count: 1, first_created_at: row.created_at });
    } else {
      existing.duplicate_count += 1;
      existing.first_created_at = row.created_at;
      existing.attempt_count = Math.max(existing.attempt_count || 0, row.attempt_count || 0);
    }
  });
  let deliveries = [...grouped.values()];
  if (!status && scope === 'important') {
    deliveries = deliveries.filter((row) =>
      ['failed', 'queued', 'scheduled'].includes(row.status) ||
      row.is_correction ||
      ['delivery_failure', 'repeated_absence', 'report_late'].includes(row.event_type)
    );
    // If nothing needs attention, show the latest successful history rather
    // than an empty log.
    if (!deliveries.length) deliveries = [...grouped.values()].slice(0, 50);
  }
  const statsMap = new Map();
  grouped.forEach((row) => statsMap.set(row.status, (statsMap.get(row.status) || 0) + 1));
  res.json({
    deliveries: deliveries.slice(0, 300),
    stats: [...statsMap].map(([statusName, count]) => ({ status: statusName, count })),
    raw_total: rows.length,
    grouped_total: grouped.size,
    scope,
  });
});

router.post('/whatsapp-deliveries/:id/retry', requireAuth, requireRole('teacher'), async (req, res) => {
  const delivery = await retryDelivery(Number(req.params.id));
  if (!delivery) return res.status(404).json({ error: 'الرسالة غير موجودة' });
  res.json(delivery);
});

router.get('/notification-settings', requireAuth, requireRole('teacher'), (_req, res) => {
  res.json(getNotificationSettings());
});

router.put('/notification-settings', requireAuth, requireRole('teacher'), (req, res) => {
  res.json(updateNotificationSettings(req.body || {}));
});

router.get('/whatsapp-recipients', requireAuth, requireRole('teacher'), (_req, res) => {
  const users = db.prepare(
    `SELECT u.id, u.name, u.email, u.role, u.phone,
            COALESCE(p.whatsapp_enabled, 1) AS whatsapp_enabled,
            COALESCE(p.consent_status, 'unknown') AS consent_status,
            COALESCE(p.enabled_categories, '') AS enabled_categories
     FROM users u
     LEFT JOIN whatsapp_recipient_preferences p ON p.user_id = u.id
     ORDER BY u.role, u.name`
  ).all();
  const guardians = db.prepare(
    `SELECT id AS student_id, full_name AS student_name, guardian_name, guardian_phone, parent_id
     FROM students ORDER BY full_name`
  ).all();
  res.json({ users, guardians });
});

router.put('/whatsapp-recipients/:userId', requireAuth, requireRole('teacher'), (req, res) => {
  const user = db.prepare(`SELECT id FROM users WHERE id = ?`).get(Number(req.params.userId));
  if (!user) return res.status(404).json({ error: 'المستخدم غير موجود' });
  const phone = normalizeWhatsAppPhone(req.body?.phone);
  if (req.body?.phone && !phone) return res.status(400).json({ error: 'رقم واتساب غير صحيح' });
  if (req.body?.phone !== undefined) db.prepare(`UPDATE users SET phone = ? WHERE id = ?`).run(phone, user.id);
  const consent = ['unknown', 'granted', 'denied'].includes(req.body?.consent_status) ? req.body.consent_status : 'unknown';
  const categories = Array.isArray(req.body?.enabled_categories)
    ? req.body.enabled_categories.join(',')
    : String(req.body?.enabled_categories || '');
  db.prepare(
    `INSERT INTO whatsapp_recipient_preferences (user_id, whatsapp_enabled, consent_status, enabled_categories)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       whatsapp_enabled = excluded.whatsapp_enabled,
       consent_status = excluded.consent_status,
       enabled_categories = excluded.enabled_categories,
       updated_at = datetime('now')`
  ).run(user.id, req.body?.whatsapp_enabled === false ? 0 : 1, consent, categories);
  res.json({ ok: true });
});

router.put('/whatsapp-guardians/:studentId', requireAuth, requireRole('teacher'), (req, res) => {
  const student = db.prepare(`SELECT id FROM students WHERE id = ?`).get(Number(req.params.studentId));
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  const phone = normalizeWhatsAppPhone(req.body?.guardian_phone);
  if (req.body?.guardian_phone && !phone) return res.status(400).json({ error: 'رقم واتساب غير صحيح' });
  db.prepare(`UPDATE students SET guardian_name = ?, guardian_phone = ? WHERE id = ?`)
    .run(String(req.body?.guardian_name || '').trim(), phone, student.id);
  res.json({ ok: true });
});

router.get('/whatsapp/webhook', (req, res) => {
  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';
  if (
    verifyToken &&
    req.query['hub.mode'] === 'subscribe' &&
    req.query['hub.verify_token'] === verifyToken
  ) {
    return res.status(200).send(req.query['hub.challenge']);
  }
  res.sendStatus(403);
});

router.post('/whatsapp/webhook', (req, res) => {
  const entries = req.body?.entry || [];
  entries.forEach((entry) => {
    (entry.changes || []).forEach((change) => {
      (change.value?.messages || []).forEach((message) => handleInboundWhatsAppMessage(message));
      (change.value?.statuses || []).forEach((status) => {
        const providerId = String(status.id || '');
        const mappedStatus =
          status.status === 'read' ? 'read'
          : status.status === 'delivered' ? 'delivered'
          : status.status === 'sent' ? 'sent'
          : status.status === 'failed' ? 'failed'
          : null;
        if (!providerId || !mappedStatus) return;
        const providerError = status.errors?.[0] || {};
        db.prepare(
          `UPDATE whatsapp_deliveries
           SET status = ?, error_message = ?, provider_error_code = ?, provider_error_subcode = ?,
               accepted_at = CASE WHEN ? IN ('sent','delivered','read') THEN COALESCE(accepted_at, datetime('now')) ELSE accepted_at END,
               delivered_at = CASE WHEN ? IN ('delivered','read') THEN COALESCE(delivered_at, datetime('now')) ELSE delivered_at END,
               read_at = CASE WHEN ? = 'read' THEN COALESCE(read_at, datetime('now')) ELSE read_at END,
               failed_at = CASE WHEN ? = 'failed' THEN datetime('now') ELSE failed_at END,
               updated_at = datetime('now')
           WHERE provider_message_id = ?`
        ).run(
          mappedStatus,
          mappedStatus === 'failed'
            ? String(providerError.title || providerError.message || providerError.error_data?.details || 'فشل الإرسال').slice(0, 500)
            : '',
          mappedStatus === 'failed' && providerError.code ? String(providerError.code) : '',
          mappedStatus === 'failed' && providerError.error_subcode ? String(providerError.error_subcode) : '',
          mappedStatus, mappedStatus, mappedStatus, mappedStatus,
          providerId
        );
      });
    });
  });
  res.sendStatus(200);
});

router.get('/notifications', requireAuth, (req, res) => {
  const state = ['unread', 'read', 'all'].includes(req.query.state) ? req.query.state : 'all';
  const importantOnly = req.query.important === '1' || state === 'unread';
  const rows = db
    .prepare(
      `SELECT * FROM notifications
        WHERE user_id = ? AND send_at <= datetime('now')
          AND (? = 'all' OR (? = 'unread' AND is_read = 0) OR (? = 'read' AND is_read = 1))
        ORDER BY is_read ASC, created_at DESC, id DESC LIMIT 500`
    )
    .all(req.user.id, state, state, state);
  let grouped = groupNotifications(rows);
  if (importantOnly) grouped = grouped.filter((row) => row.is_important);
  if (state === 'unread') grouped = grouped.filter((row) => !row.is_read);
  if (state === 'read') grouped = grouped.filter((row) => row.is_read);
  res.json(grouped.slice(0, 200));
});

router.get('/notification-preferences', requireAuth, (req, res) => {
  const pref = db
    .prepare(`SELECT * FROM notification_preferences WHERE user_id = ?`)
    .get(req.user.id);
  const whatsappPref = db.prepare(`SELECT * FROM whatsapp_recipient_preferences WHERE user_id = ?`).get(req.user.id);
  res.json({
    ...(pref || {
      user_id: req.user.id,
      enabled_categories: 'attendance,recitation,review,exam,certificate,message,plan,activity,report,admin,general,followup',
      quiet_from: '22:00',
      quiet_to: '07:00',
      mobile_enabled: 1,
    }),
    whatsapp_enabled: whatsappPref ? Boolean(whatsappPref.whatsapp_enabled) : true,
    consent_status: whatsappPref?.consent_status || 'unknown',
    phone: req.user.phone || '',
  });
});

router.put('/notification-preferences', requireAuth, (req, res) => {
  const {
    enabled_categories,
    quiet_from,
    quiet_to,
    mobile_enabled,
    whatsapp_enabled,
    consent_status,
    phone,
  } = req.body || {};
  const categories = Array.isArray(enabled_categories)
    ? enabled_categories.join(',')
    : String(enabled_categories || 'attendance,recitation,review,exam,certificate,message,plan,activity,report,admin,general');
  db.prepare(
    `INSERT INTO notification_preferences
       (user_id, enabled_categories, quiet_from, quiet_to, mobile_enabled)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       enabled_categories = excluded.enabled_categories,
       quiet_from = excluded.quiet_from,
       quiet_to = excluded.quiet_to,
       mobile_enabled = excluded.mobile_enabled,
       updated_at = datetime('now')`
  ).run(
    req.user.id,
    categories,
    String(quiet_from || '22:00'),
    String(quiet_to || '07:00'),
    mobile_enabled === false ? 0 : 1
  );
  if (phone !== undefined && normalizeWhatsAppPhone(phone) !== normalizeWhatsAppPhone(req.user.phone)) {
    return res.status(400).json({ error: 'لتغيير رقم واتساب استخدم إعدادات الحساب وأكمل التحقق من الرقم الجديد' });
  }
  if (whatsapp_enabled !== undefined || consent_status !== undefined) {
    const consent = ['unknown', 'granted', 'denied'].includes(consent_status) ? consent_status : 'unknown';
    db.prepare(
      `INSERT INTO whatsapp_recipient_preferences (user_id, whatsapp_enabled, consent_status, enabled_categories)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         whatsapp_enabled = excluded.whatsapp_enabled,
         consent_status = excluded.consent_status,
         enabled_categories = excluded.enabled_categories,
         updated_at = datetime('now')`
    ).run(req.user.id, whatsapp_enabled === false ? 0 : 1, consent, categories);
  }
  res.json({ ok: true });
});

router.post('/notifications/send', requireAuth, requireRole('teacher'), (req, res) => {
  const { audience, student_id, circle_id, title, body, category, send_at, document_url, idempotency_key } = req.body || {};
  if (!title || !body) {
    return res.status(400).json({ error: 'يرجى كتابة عنوان الإشعار ونصه' });
  }

  const validCategory = ['attendance', 'recitation', 'review', 'exam', 'certificate', 'message', 'plan', 'activity', 'report', 'admin', 'general', 'followup'].includes(category)
    ? category
    : 'admin';

  let sendAt = null;
  if (send_at) {
    const date = new Date(send_at);
    if (Number.isNaN(date.getTime())) {
      return res.status(400).json({ error: 'وقت الجدولة غير صحيح' });
    }
    sendAt = date.toISOString().replace('T', ' ').slice(0, 19);
  }

  const targets = new Set();
  if (audience === 'parent' && !student_id) {
    db.prepare(`SELECT id FROM users WHERE role = 'parent'`).all().forEach((row) => targets.add(row.id));
  } else if (audience === 'student' && student_id) {
    const student = db.prepare(`SELECT user_id FROM students WHERE id = ?`).get(Number(student_id));
    if (student?.user_id) targets.add(student.user_id);
  } else if (audience === 'parent' && student_id) {
    const student = db.prepare(`SELECT parent_id FROM students WHERE id = ?`).get(Number(student_id));
    if (student?.parent_id) targets.add(student.parent_id);
  } else if (audience === 'circle_students' && circle_id) {
    db.prepare(`SELECT user_id FROM students WHERE circle_id = ? AND user_id IS NOT NULL`)
      .all(Number(circle_id))
      .forEach((row) => targets.add(row.user_id));
  } else if (audience === 'circle_parents' && circle_id) {
    db.prepare(`SELECT parent_id FROM students WHERE circle_id = ? AND parent_id IS NOT NULL`)
      .all(Number(circle_id))
      .forEach((row) => targets.add(row.parent_id));
  } else if (audience === 'teachers') {
    db.prepare(`SELECT id FROM users WHERE role = 'teacher'`).all().forEach((row) => targets.add(row.id));
  } else if (audience === 'parents') {
    db.prepare(`SELECT id FROM users WHERE role = 'parent'`).all().forEach((row) => targets.add(row.id));
  } else if (audience === 'students') {
    db.prepare(`SELECT id FROM users WHERE role = 'student'`).all().forEach((row) => targets.add(row.id));
  } else if (audience === 'general') {
    db.prepare(`SELECT id FROM users`).all().forEach((row) => targets.add(row.id));
  } else {
    return res.status(400).json({ error: 'يرجى تحديد مستلمي الإشعار بشكل صحيح' });
  }

  const broadcastKey = String(idempotency_key || '').trim().slice(0, 120)
    || `auto:${req.user.id}:${audience}:${student_id || circle_id || 'all'}:${sendAt || ''}:${String(title).trim()}:${String(body).trim()}`;
  let queued = 0;
  let skipped = 0;
  targets.forEach((userId) => {
    const notificationId = createNotification(
      userId,
      String(title).trim(),
      String(body).trim(),
      validCategory,
      {
        sendAt,
        sourceType: 'admin',
        eventType: 'admin_announcement',
        documentUrl: document_url || '',
        studentId: student_id ? Number(student_id) : undefined,
        dedupeKey: `broadcast:${broadcastKey}`,
      }
    );
    if (notificationId) queued += 1; else skipped += 1;
  });

  // Parents who have no platform account still receive the broadcast on the
  // guardian WhatsApp number recorded with their student, de-duplicated by phone.
  if (['general', 'parent', 'parents', 'circle_parents'].includes(audience)) {
    const guardianRows = audience === 'circle_parents'
      ? db.prepare(`SELECT id, guardian_name, guardian_phone FROM students WHERE circle_id = ? AND parent_id IS NULL AND guardian_phone <> ''`).all(Number(circle_id))
      : db.prepare(`SELECT id, guardian_name, guardian_phone FROM students WHERE parent_id IS NULL AND guardian_phone <> ''`).all();
    const seenPhones = new Set(
      [...targets].map((id) => normalizeWhatsAppPhone(db.prepare(`SELECT phone FROM users WHERE id = ?`).get(id)?.phone)).filter(Boolean)
    );
    guardianRows.forEach((guardian) => {
      const phone = normalizeWhatsAppPhone(guardian.guardian_phone);
      if (!phone || seenPhones.has(phone)) { skipped += 1; return; }
      seenPhones.add(phone);
      const result = queueWhatsAppDelivery({
        phone,
        recipientName: guardian.guardian_name || 'ولي أمر',
        role: 'parent',
        studentId: guardian.id,
        title: String(title).trim(),
        body: String(body).trim(),
        category: validCategory,
        eventType: 'admin_announcement',
        documentUrl: document_url || '',
        scheduledFor: sendAt,
        idempotencyKey: `wa:broadcast:${broadcastKey}:guardian:${phone}`,
      });
      if (result.duplicate || result.skipped) skipped += 1; else queued += 1;
    });
  }

  res.status(201).json({ ok: true, recipients: queued + skipped, queued, skipped, scheduled: Boolean(sendAt) });
});

router.post('/notifications/read-all', requireAuth, (req, res) => {
  const result = db.prepare(
    `UPDATE notifications
        SET is_read = 1, read_at = COALESCE(read_at, datetime('now'))
      WHERE user_id = ? AND is_read = 0 AND send_at <= datetime('now')`
  ).run(req.user.id);
  res.json({ ok: true, updated: result.changes, unread: unreadNotificationCount(req.user.id) });
});

router.post('/notifications/:id/read', requireAuth, (req, res) => {
  const row = db.prepare(
    `SELECT * FROM notifications WHERE id = ? AND user_id = ?`
  ).get(Number(req.params.id), req.user.id);
  if (!row) return res.status(404).json({ error: 'الرسالة غير موجودة' });
  // Mark every historical exact copy read so the same message cannot return
  // to the unread list through an older duplicate row.
  const result = db.prepare(
    `UPDATE notifications
        SET is_read = 1, read_at = COALESCE(read_at, datetime('now'))
      WHERE user_id = ? AND title = ? AND body = ? AND category = ?
        AND COALESCE(source_type, '') = COALESCE(?, '')
        AND COALESCE(source_id, -1) = COALESCE(?, -1)`
  ).run(req.user.id, row.title, row.body, row.category, row.source_type || '', row.source_id);
  res.json({ ok: true, updated: result.changes, unread: unreadNotificationCount(req.user.id) });
});

module.exports = router;
