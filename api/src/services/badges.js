// Rozetler ("Rozetler", Moodle Badges / Teams-Classroom takdiri).
//
// Sistem rozetleri ders başına hesaplanır ve bir kez verilir (user_badges UNIQUE). Ölçütler:
//   - early_bird  "Erken Kuş":       derste en az 3 ödevin İLK teslimi son tarihten (ek süre varsa ek
//                                     süreli tarihten) en az 24 saat önce yapılmış.
//   - on_time     "Zamanında":       süresi dolan hiçbir ödev eksik/geç değil (son sürüm is_late = false)
//                                     ve en az 3 ödev zamanında teslim edilmiş.
//   - full_marks  "Tam Puan":        geri verilmiş (returned_at dolu) bir notta puan − geç cezası ≥ azami puan.
//   - regular_attendance "Düzenli Katılım": başlamış ve İzinli olmayan en az 5 oturum, katılım oranı
//                                     (Var + Geç) / (başlamış − İzinli) ≥ %90 (services/attendance.js tanımı).
//   - peer_helper "Akran Destekçisi": derste en az 3 akran değerlendirmesi gönderilmiş.
// Yalnızca yayımlanmış, öğrenciye atanmış ve muaf tutulmadığı ödevler sayılır; grup ödevinde grubun
// teslimi tüm üyeler için geçerlidir. Rozet bir kez verildikten sonra otomatik geri alınmaz.
//
// awardForSubmission / evaluateCourseBadges asla hata fırlatmaz (notify() gibi): ana işlem etkilenmez.
const { z } = require('zod');
const { pool } = require('../db');
const { notify } = require('../notifications/notify');
const { ownerIds } = require('./submissions');

const iso = (d) => (d instanceof Date ? d.toISOString() : d);

// Arayüzdeki sabit lucide simge listesi (web/src/components/BadgeIcon.jsx ile aynı)
const ICONS = [
  'award', 'star', 'trophy', 'medal', 'crown', 'rocket', 'heart', 'lightbulb', 'sparkles', 'target',
  'thumbs-up', 'zap', 'book-open', 'flame', 'gem', 'sunrise', 'clock', 'calendar-check', 'handshake',
];
const COLORS = ['indigo', 'emerald', 'amber', 'rose', 'sky', 'violet', 'slate'];

const EARLY_HOURS = 24;
const EARLY_TARGET = 3;
const ON_TIME_TARGET = 3;
const ATTENDANCE_MIN_SESSIONS = 5;
const ATTENDANCE_MIN_RATE = 90;
const PEER_TARGET = 3;

// Her sistem rozeti: istatistikten kazanıldı mı + ilerleme ipucu
const RULES = {
  early_bird: (s) => ({
    earned: s.early >= EARLY_TARGET,
    current: Math.min(s.early, EARLY_TARGET),
    target: EARLY_TARGET,
    hint: `${s.early}/${EARLY_TARGET} ödev son tarihten en az ${EARLY_HOURS} saat önce teslim edildi`,
  }),
  on_time: (s) => ({
    earned: s.missed === 0 && s.onTime >= ON_TIME_TARGET,
    current: s.missed > 0 ? 0 : Math.min(s.onTime, ON_TIME_TARGET),
    target: ON_TIME_TARGET,
    hint: s.missed > 0
      ? `${s.missed} ödev geç ya da eksik teslim edildi`
      : `${s.onTime}/${ON_TIME_TARGET} ödev zamanında teslim edildi`,
  }),
  full_marks: (s) => ({
    earned: s.fullMarks >= 1,
    current: Math.min(s.fullMarks, 1),
    target: 1,
    hint: s.fullMarks >= 1 ? 'Bir ödevden tam puan alındı' : 'Henüz tam puan alınan ödev yok',
  }),
  regular_attendance: (s) => {
    const rate = s.counted > 0 ? Math.round((s.attended / s.counted) * 10000) / 100 : null;
    return {
      earned: s.counted >= ATTENDANCE_MIN_SESSIONS && rate !== null && rate >= ATTENDANCE_MIN_RATE,
      current: Math.min(s.counted, ATTENDANCE_MIN_SESSIONS),
      target: ATTENDANCE_MIN_SESSIONS,
      hint: rate === null
        ? `En az ${ATTENDANCE_MIN_SESSIONS} oturumda %${ATTENDANCE_MIN_RATE} katılım gerekli`
        : `${s.counted} oturum, katılım %${rate} (en az ${ATTENDANCE_MIN_SESSIONS} oturumda %${ATTENDANCE_MIN_RATE} gerekli)`,
    };
  },
  peer_helper: (s) => ({
    earned: s.peerReviews >= PEER_TARGET,
    current: Math.min(s.peerReviews, PEER_TARGET),
    target: PEER_TARGET,
    hint: `${s.peerReviews}/${PEER_TARGET} akran değerlendirmesi tamamlandı`,
  }),
};
const SYSTEM_CODES = Object.keys(RULES);

/* ---------- Doğrulama şemaları ---------- */
const nameField = z.string().trim().min(1, 'Rozet adı boş olamaz').max(80, 'Rozet adı en fazla 80 karakter olabilir');
const descriptionField = z.string().trim().max(500, 'Açıklama en fazla 500 karakter olabilir');
const iconField = z.enum(ICONS, { message: 'Geçersiz simge' });
const colorField = z.enum(COLORS, { message: 'Geçersiz renk' });

const createBadgeSchema = z.object({
  name: nameField,
  description: descriptionField.optional().default(''),
  icon: iconField.optional().default('award'),
  color: colorField.optional().default('indigo'),
});

const updateBadgeSchema = z
  .object({
    name: nameField.optional(),
    description: descriptionField.optional(),
    icon: iconField.optional(),
    color: colorField.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: 'Değiştirilecek en az bir alan gönderin' });

const awardSchema = z.object({
  studentIds: z.array(z.number().int().positive()).min(1, 'En az bir öğrenci seçin').max(500),
  note: z.string().trim().max(500, 'Not en fazla 500 karakter olabilir').optional().default(''),
});

/* ---------- Biçimlendirme ---------- */
function formatBadge(row) {
  return {
    id: row.id,
    courseId: row.course_id,
    code: row.code,
    isSystem: row.course_id === null,
    name: row.name,
    description: row.description,
    icon: row.icon,
    color: row.color,
    createdAt: iso(row.created_at),
  };
}

/* ---------- İstatistik ve otomatik verme ---------- */

// Dersteki öğrencilerin (studentIds null ise tüm kayıtlı öğrencilerin) rozet istatistikleri.
// Döner: Map<studentId, { early, onTime, missed, fullMarks, counted, attended, peerReviews }>
async function courseStats(db, courseId, studentIds = null) {
  const { rows } = await db.query(
    `WITH st AS (
       SELECT e.student_id FROM enrollments e
        WHERE e.course_id = $1 AND ($2::int[] IS NULL OR e.student_id = ANY($2::int[]))
     ),
     per AS (
       SELECT st.student_id, a.max_points,
              COALESCE(extension_due_at(a.id, st.student_id), a.due_at) AS due,
              f.first_at, l.sub_id, l.is_late, l.points, l.penalty
         FROM st
         JOIN assignments a ON a.course_id = $1 AND a.is_published
          AND is_assigned_to(a.id, st.student_id) AND NOT is_excused(a.id, st.student_id)
         LEFT JOIN LATERAL (
           SELECT s.id AS sub_id, s.is_late, g.points, g.late_penalty_applied AS penalty
             FROM submissions s
             LEFT JOIN grades g ON g.submission_id = s.id AND g.returned_at IS NOT NULL
            WHERE s.assignment_id = a.id AND is_submission_of(s.student_id, s.group_id, st.student_id)
            ORDER BY s.version DESC
            LIMIT 1
         ) l ON TRUE
         LEFT JOIN LATERAL (
           SELECT MIN(s.submitted_at) AS first_at
             FROM submissions s
            WHERE s.assignment_id = a.id AND is_submission_of(s.student_id, s.group_id, st.student_id)
         ) f ON TRUE
     ),
     work AS (
       SELECT st.student_id,
              COUNT(per.due) FILTER (WHERE per.first_at <= per.due - make_interval(hours => $3))::int AS early,
              COUNT(per.due) FILTER (WHERE per.sub_id IS NOT NULL AND NOT per.is_late)::int AS on_time,
              COUNT(per.due) FILTER (WHERE (per.sub_id IS NULL AND per.due < now())
                                        OR (per.sub_id IS NOT NULL AND per.is_late))::int AS missed,
              COUNT(per.due) FILTER (WHERE per.points IS NOT NULL
                                        AND per.points - per.penalty >= per.max_points)::int AS full_marks
         FROM st LEFT JOIN per ON per.student_id = st.student_id
        GROUP BY st.student_id
     ),
     att AS (
       SELECT st.student_id,
              COUNT(s.id) FILTER (WHERE r.status IS DISTINCT FROM 'excused')::int AS counted,
              COUNT(s.id) FILTER (WHERE r.status IN ('present', 'late'))::int AS attended
         FROM st
         LEFT JOIN attendance_sessions s ON s.course_id = $1 AND s.starts_at <= now()
         LEFT JOIN attendance_records r ON r.session_id = s.id AND r.student_id = st.student_id
        GROUP BY st.student_id
     ),
     peer AS (
       SELECT pr.reviewer_id AS student_id, COUNT(*)::int AS reviews
         FROM peer_review_assignments pr
         JOIN assignments a ON a.id = pr.assignment_id AND a.course_id = $1
        WHERE pr.submitted_at IS NOT NULL AND pr.reviewer_id IN (SELECT student_id FROM st)
        GROUP BY pr.reviewer_id
     )
     SELECT w.*, att.counted, att.attended, COALESCE(peer.reviews, 0) AS peer_reviews
       FROM work w
       JOIN att ON att.student_id = w.student_id
       LEFT JOIN peer ON peer.student_id = w.student_id`,
    [courseId, studentIds, EARLY_HOURS],
  );
  return new Map(rows.map((r) => [r.student_id, {
    early: r.early,
    onTime: r.on_time,
    missed: r.missed,
    fullMarks: r.full_marks,
    counted: r.counted,
    attended: r.attended,
    peerReviews: r.peer_reviews,
  }]));
}

// İstatistiklerden kazanılan sistem rozetlerini verir (zaten verilmişse atlanır) ve yeni
// kazananlara badge_awarded bildirimi gönderir. Döner: yeni verilen [{ studentId, code }]
async function awardFromStats(db, courseId, stats) {
  const studentIds = [];
  const codes = [];
  for (const [studentId, s] of stats) {
    for (const code of SYSTEM_CODES) {
      if (RULES[code](s).earned) {
        studentIds.push(studentId);
        codes.push(code);
      }
    }
  }
  if (studentIds.length === 0) return [];
  const { rows } = await db.query(
    `INSERT INTO user_badges (badge_id, student_id, course_id)
     SELECT b.id, x.student_id, $1
       FROM unnest($2::int[], $3::text[]) AS x(student_id, code)
       JOIN badges b ON b.code = x.code
     ON CONFLICT DO NOTHING
     RETURNING badge_id, student_id`,
    [courseId, studentIds, codes],
  );
  if (rows.length === 0) return [];
  const { rows: badgeRows } = await db.query(
    `SELECT b.id, b.code, b.name, c.code AS course_code
       FROM badges b CROSS JOIN courses c
      WHERE b.id = ANY($1::int[]) AND c.id = $2`,
    [[...new Set(rows.map((r) => r.badge_id))], courseId],
  );
  const awarded = [];
  for (const b of badgeRows) {
    const ids = rows.filter((r) => r.badge_id === b.id).map((r) => r.student_id);
    await notify(ids, 'badge_awarded', `Yeni rozet: ${b.name} (${b.course_code})`, courseId, { db });
    for (const id of ids) awarded.push({ studentId: id, code: b.code });
  }
  return awarded.sort((a, b) => a.studentId - b.studentId || a.code.localeCompare(b.code));
}

function logError(err) {
  if (process.env.NODE_ENV !== 'test') console.error('Rozet hesaplanamadı:', err);
}

// Dersin sistem rozetlerini yeniden hesaplar (studentIds null: tüm kayıtlı öğrenciler; geriye
// dönük doldurma). Hata fırlatmaz; döner: yeni verilen rozetler.
async function evaluateCourseBadges(courseId, studentIds = null, { db = pool } = {}) {
  try {
    if (Array.isArray(studentIds) && studentIds.length === 0) return [];
    const stats = await courseStats(db, courseId, studentIds);
    return await awardFromStats(db, courseId, stats);
  } catch (err) {
    logError(err);
    return [];
  }
}

// Teslim/geri verilen not sonrası: teslimin dersinde teslim sahiplerinin (grup ödevinde tüm
// üyelerin) rozetlerini hesaplar. Hata fırlatmaz.
async function awardForSubmission(submissionId, { db = pool } = {}) {
  try {
    const { rows: [sub] } = await db.query(
      `SELECT s.student_id, s.group_id, a.course_id
         FROM submissions s JOIN assignments a ON a.id = s.assignment_id
        WHERE s.id = $1`,
      [submissionId],
    );
    if (!sub) return [];
    const ids = await ownerIds(db, { studentId: sub.student_id, groupId: sub.group_id });
    return await evaluateCourseBadges(sub.course_id, ids, { db });
  } catch (err) {
    logError(err);
    return [];
  }
}

module.exports = {
  ICONS,
  COLORS,
  RULES,
  SYSTEM_CODES,
  createBadgeSchema,
  updateBadgeSchema,
  awardSchema,
  formatBadge,
  courseStats,
  awardFromStats,
  evaluateCourseBadges,
  awardForSubmission,
};
