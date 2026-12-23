// Grup ödevleri: gruplar, üyeler ve rastgele grup oluşturma.
// Bir öğrenci bir ödevde en fazla bir gruptadır (assignment_group_members_assignment_student_key).
const { AppError } = require('../errors');

const invalid = (path, message) => new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', [
  { path, message },
]);

// Ödevin grupları (ada göre) ve üyeleri. Döner: [{ id, name, members: [{ id, fullName, email }], submissionCount }]
async function loadGroups(db, assignmentId) {
  const { rows: groups } = await db.query(
    `SELECT gr.id, gr.name,
            (SELECT COUNT(*)::int FROM submissions s WHERE s.group_id = gr.id) AS submission_count
       FROM assignment_groups gr
      WHERE gr.assignment_id = $1
      ORDER BY gr.name, gr.id`,
    [assignmentId],
  );
  const { rows: members } = await db.query(
    `SELECT m.group_id, u.id, u.full_name, u.email
       FROM assignment_group_members m JOIN users u ON u.id = m.student_id
      WHERE m.assignment_id = $1
      ORDER BY u.full_name, u.id`,
    [assignmentId],
  );
  const byGroup = new Map(groups.map((g) => [g.id, []]));
  for (const m of members) byGroup.get(m.group_id)?.push({ id: m.id, fullName: m.full_name, email: m.email });
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    members: byGroup.get(g.id),
    submissionCount: g.submission_count,
  }));
}

// Ödevin atandığı ama hiçbir gruba girmemiş öğrenciler (ada göre)
async function ungroupedStudents(db, assignment) {
  const { rows } = await db.query(
    `SELECT u.id, u.full_name, u.email
       FROM enrollments en JOIN users u ON u.id = en.student_id
      WHERE en.course_id = $2 AND is_assigned_to($1, en.student_id)
        AND NOT EXISTS (
          SELECT 1 FROM assignment_group_members m WHERE m.assignment_id = $1 AND m.student_id = en.student_id
        )
      ORDER BY u.full_name, u.id`,
    [assignment.id, assignment.course_id],
  );
  return rows.map((r) => ({ id: r.id, fullName: r.full_name, email: r.email }));
}

// Grup yönetimi yalnızca grup ödevinde yapılır
function assertGroupAssignment(assignment) {
  if (!assignment.is_group) {
    throw new AppError(409, 'NOT_GROUP_ASSIGNMENT', 'Bu ödev grup ödevi değil; önce ödevi grup ödevi yapın');
  }
}

// Üye kimlikleri derse kayıtlı ve ödevin atandığı öğrenciler olmalı; değilse 400
async function assertValidMembers(db, assignment, ids) {
  if (ids.length === 0) return;
  const { rows } = await db.query(
    `SELECT student_id FROM enrollments
      WHERE course_id = $1 AND student_id = ANY($2::int[]) AND is_assigned_to($3, student_id)`,
    [assignment.course_id, ids, assignment.id],
  );
  if (rows.length !== ids.length) {
    const ok = new Set(rows.map((r) => r.student_id));
    throw invalid('memberIds', `Derse kayıtlı olmayan ya da ödevin atanmadığı öğrenci seçildi: ${ids.filter((id) => !ok.has(id)).join(', ')}`);
  }
}

// Grubun üyelerini verilen listeyle değiştirir. Başka gruptaki öğrenci seçilirse 409 ALREADY_IN_GROUP.
// Transaction içinde çağrılmalıdır.
async function setMembers(db, assignment, groupId, ids) {
  const unique = [...new Set(ids)];
  await assertValidMembers(db, assignment, unique);
  const { rows: taken } = await db.query(
    `SELECT u.full_name, gr.name AS group_name
       FROM assignment_group_members m
       JOIN users u ON u.id = m.student_id
       JOIN assignment_groups gr ON gr.id = m.group_id
      WHERE m.assignment_id = $1 AND m.group_id <> $2 AND m.student_id = ANY($3::int[])
      ORDER BY u.full_name`,
    [assignment.id, groupId, unique],
  );
  if (taken.length > 0) {
    throw new AppError(
      409,
      'ALREADY_IN_GROUP',
      `Öğrenci zaten başka bir grupta: ${taken.map((t) => `${t.full_name} (${t.group_name})`).join(', ')}`,
    );
  }
  await db.query('DELETE FROM assignment_group_members WHERE group_id = $1', [groupId]);
  if (unique.length > 0) {
    await db.query(
      `INSERT INTO assignment_group_members (group_id, assignment_id, student_id)
       SELECT $1, $2, unnest($3::int[])`,
      [groupId, assignment.id, unique],
    );
  }
}

// ids'i `size` kişilik gruplara böler: grup sayısı ⌈n/size⌉, boyutlar en fazla 1 farklı
// (ör. 7 öğrenci, 3 kişilik → 3, 2, 2). random: testlerde sabitlemek için.
function splitIntoGroups(ids, size, random = Math.random) {
  const shuffled = [...ids];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const count = Math.ceil(shuffled.length / size);
  const groups = Array.from({ length: count }, () => []);
  shuffled.forEach((id, i) => groups[i % count].push(id));
  return groups;
}

// Postgres benzersizlik ihlalini (aynı ad / aynı öğrenci) anlaşılır hataya çevirir
function mapGroupError(err) {
  if (err && err.code === '23505') {
    if (err.constraint === 'assignment_groups_assignment_name_key') {
      return new AppError(409, 'GROUP_NAME_TAKEN', 'Bu ödevde aynı adda bir grup zaten var');
    }
    if (err.constraint === 'assignment_group_members_assignment_student_key') {
      return new AppError(409, 'ALREADY_IN_GROUP', 'Öğrenci zaten başka bir grupta');
    }
  }
  return err;
}

module.exports = {
  loadGroups,
  ungroupedStudents,
  assertGroupAssignment,
  setMembers,
  splitIntoGroups,
  mapGroupError,
};
