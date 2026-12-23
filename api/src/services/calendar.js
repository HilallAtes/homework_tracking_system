// Takvim (GET /api/calendar ve .ics akışları): kullanıcının derslerindeki ödev teslim tarihleri.
// Öğrenci: kayıtlı olduğu derslerin yayındaki ödevleri; ek süre varsa öğrencinin bitiş tarihi.
// Eğitmen: kendi derslerinin tüm ödevleri (taslaklar dahil) ve zamanlanmış yayın anları.
const crypto = require('crypto');
const { STUDENT_ASSIGNMENT_SELECT } = require('./assignments');
const { buildCalendar } = require('./ics');
const { appUrl } = require('../mail/templates');

const DAY = 24 * 3600 * 1000;
// .ics akışı/indirmesi bu aralığı kapsar (takvim istemcileri aralık parametresi göndermez)
const FEED_PAST_DAYS = 90;
const FEED_FUTURE_DAYS = 365;

const iso = (d) => (d instanceof Date ? d.toISOString() : d);

// Öğrencinin bir ödevi görebilmesi için koşullar: yayında, derse kayıtlı ve ödev ona atanmış
// (assignment_assignees boşsa tüm sınıfa atanmıştır). $2 öğrenci kimliğidir.
const STUDENT_VISIBILITY = `
  a.is_published
  AND EXISTS (SELECT 1 FROM enrollments en WHERE en.course_id = a.course_id AND en.student_id = $2)
  AND is_assigned_to(a.id, $2)
`;

// Öğrenci için takvim durumu: muaf / teslim edildi / geç teslim / bekliyor / gecikti
function studentStatus(row, now) {
  if (row.excused) return 'excused';
  if (row.latest_submission_late === false) return 'submitted';
  if (row.latest_submission_late === true) return 'late';
  return new Date(row.effective_due_at) < now ? 'overdue' : 'pending';
}

async function studentEvents(db, studentId, from, to, now) {
  const { rows } = await db.query(
    `SELECT x.*, c.code AS course_code, c.name AS course_name
       FROM (
         ${STUDENT_ASSIGNMENT_SELECT}
         WHERE ${STUDENT_VISIBILITY}
           AND COALESCE(e.new_due_at, a.due_at) >= $1
           AND COALESCE(e.new_due_at, a.due_at) < $3
       ) x
       JOIN courses c ON c.id = x.course_id
      ORDER BY x.effective_due_at ASC, x.id ASC`,
    [from, studentId, to],
  );
  return rows.map((row) => ({
    id: `due-${row.id}`,
    type: 'due',
    at: iso(row.effective_due_at),
    assignmentId: row.id,
    courseId: row.course_id,
    courseCode: row.course_code,
    courseName: row.course_name,
    title: row.title,
    dueAt: iso(row.due_at),
    effectiveDueAt: iso(row.effective_due_at),
    isExtended: row.effective_due_at.getTime() !== row.due_at.getTime(),
    isPublished: true,
    status: studentStatus(row, now),
    updatedAt: iso(row.updated_at),
  }));
}

async function instructorEvents(db, instructorId, from, to) {
  const { rows } = await db.query(
    `SELECT a.*, c.code AS course_code, c.name AS course_name,
            -- Grup ödevinde teslim eden grupların üyeleri sayılır
            CASE WHEN a.is_group THEN
              (SELECT COUNT(DISTINCT m.student_id)::int FROM assignment_group_members m
                WHERE m.assignment_id = a.id
                  AND EXISTS (SELECT 1 FROM submissions s WHERE s.group_id = m.group_id))
            ELSE
              (SELECT COUNT(DISTINCT s.student_id)::int FROM submissions s
                WHERE s.assignment_id = a.id)
            END AS submitted_count,
            (SELECT COUNT(*)::int FROM enrollments en WHERE en.course_id = a.course_id) AS student_count
       FROM assignments a
       JOIN courses c ON c.id = a.course_id
      WHERE c.instructor_id = $1
        AND ((a.due_at >= $2 AND a.due_at < $3)
          OR (a.scheduled_publish_at >= $2 AND a.scheduled_publish_at < $3))`,
    [instructorId, from, to],
  );
  const events = [];
  for (const row of rows) {
    const base = {
      assignmentId: row.id,
      courseId: row.course_id,
      courseCode: row.course_code,
      courseName: row.course_name,
      title: row.title,
      dueAt: iso(row.due_at),
      isPublished: row.is_published,
      scheduledPublishAt: iso(row.scheduled_publish_at),
      submittedCount: row.submitted_count,
      studentCount: row.student_count,
      updatedAt: iso(row.updated_at),
    };
    if (row.due_at >= from && row.due_at < to) {
      events.push({ id: `due-${row.id}`, type: 'due', at: iso(row.due_at), ...base });
    }
    if (row.scheduled_publish_at && row.scheduled_publish_at >= from && row.scheduled_publish_at < to) {
      events.push({ id: `publish-${row.id}`, type: 'publish', at: iso(row.scheduled_publish_at), ...base });
    }
  }
  events.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.assignmentId - y.assignmentId));
  return events;
}

// user: { id, role }. Öğrenci/eğitmen dışındaki rollere boş liste döner (uçlar rolü ayrıca denetler).
async function listCalendarEvents(db, user, { from, to }, now = new Date()) {
  if (user.role === 'student') return studentEvents(db, user.id, from, to, now);
  if (user.role === 'instructor') return instructorEvents(db, user.id, from, to);
  return [];
}

const STATUS_TEXT = {
  submitted: 'Teslim edildi',
  late: 'Geç teslim edildi',
  pending: 'Bekliyor',
  overdue: 'Gecikti',
  excused: 'Muaf',
};

// Takvim olayları → VEVENT girdileri. UID ödev (ve olay türü) başına sabittir.
function toIcsEvents(events, role) {
  const base = appUrl();
  return events.map((ev) => {
    const isPublish = ev.type === 'publish';
    const draft = role === 'instructor' && !ev.isPublished && !isPublish ? '[Taslak] ' : '';
    const summary = isPublish
      ? `Yayın: ${ev.title} (${ev.courseCode})`
      : `${draft}Teslim: ${ev.title} (${ev.courseCode})`;
    const lines = [`Ders: ${ev.courseCode} — ${ev.courseName}`];
    if (role === 'student') {
      if (ev.isExtended) lines.push('Size ek süre verildi.');
      lines.push(`Durum: ${STATUS_TEXT[ev.status]}`);
    } else if (isPublish) {
      lines.push('Ödev bu saatte otomatik olarak yayına alınacak.');
    } else {
      lines.push(`Teslim eden: ${ev.submittedCount}/${ev.studentCount}`);
    }
    let url;
    if (role === 'student') url = `${base}/assignments/${ev.assignmentId}`;
    else if (ev.isPublished) url = `${base}/grading/${ev.assignmentId}`;
    else url = `${base}/courses/${ev.courseId}`;
    lines.push(url);
    return {
      uid: `${isPublish ? 'publish' : 'assignment'}-${ev.assignmentId}@odev-takip`,
      start: new Date(ev.at),
      summary,
      description: lines.join('\n'),
      url,
      categories: ev.courseCode,
      status: draft || isPublish ? 'TENTATIVE' : 'CONFIRMED',
      lastModified: ev.updatedAt ? new Date(ev.updatedAt) : undefined,
    };
  });
}

// Kullanıcının .ics içeriği (abonelik akışı ve tek seferlik indirme aynı içeriği üretir)
async function buildUserCalendar(db, user, now = new Date()) {
  const from = new Date(now.getTime() - FEED_PAST_DAYS * DAY);
  const to = new Date(now.getTime() + FEED_FUTURE_DAYS * DAY);
  const events = await listCalendarEvents(db, user, { from, to }, now);
  return buildCalendar(toIcsEvents(events, user.role), { name: `Ödev Takip — ${user.fullName}`, now });
}

/* ---------- Abonelik token'ı ---------- */

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const FEED_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

const feedPath = (token) => `/api/calendar/feed/${token}.ics`;
const feedUrl = (token) => `${appUrl()}${feedPath(token)}`;

// Yeni token üretir (varsa eskisinin yerine geçer). Düz token yalnızca burada döner.
async function rotateFeedToken(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const { rows: [row] } = await db.query(
    `INSERT INTO calendar_feed_tokens (user_id, token_hash) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, created_at = now(), last_used_at = NULL
     RETURNING created_at`,
    [userId, hashToken(token)],
  );
  return { token, createdAt: iso(row.created_at) };
}

// Token'dan kullanıcıyı bulur. Arama özet üzerinden yapılır; düz token hiçbir yerde
// karşılaştırılmaz (zamanlama farkından bilgi sızmaz). Bulunamazsa null.
async function findFeedUser(db, token) {
  if (!FEED_TOKEN_PATTERN.test(token)) return null;
  const { rows: [row] } = await db.query(
    `UPDATE calendar_feed_tokens t SET last_used_at = now()
       FROM users u
      WHERE t.token_hash = $1 AND u.id = t.user_id AND u.is_active
      RETURNING u.id, u.full_name, u.role`,
    [hashToken(token)],
  );
  return row ? { id: row.id, fullName: row.full_name, role: row.role } : null;
}

module.exports = {
  listCalendarEvents,
  buildUserCalendar,
  toIcsEvents,
  rotateFeedToken,
  findFeedUser,
  hashToken,
  feedPath,
  feedUrl,
  STUDENT_VISIBILITY,
};
