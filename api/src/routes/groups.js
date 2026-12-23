// /api/assignments/:id/groups — grup ödevlerinin grupları (eğitmen) ve /:id/my-group (öğrenci).
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const {
  authenticate, requireCourseInstructor, requireEnrollment, validate,
} = require('../middleware');
const {
  loadGroups, ungroupedStudents, assertGroupAssignment, setMembers, splitIntoGroups, mapGroupError,
} = require('../services/groups');

const router = express.Router();

const positiveId = z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number);
const idParams = z.object({ id: positiveId });
const groupParams = z.object({ id: positiveId, groupId: positiveId });

const groupName = z.string({ message: 'Grup adı metin olmalı' }).trim()
  .min(1, 'Grup adı boş olamaz')
  .max(100, 'Grup adı en fazla 100 karakter olabilir');
const memberIds = z.array(
  z.number({ message: 'Öğrenci kimliği sayı olmalı' }).int('Öğrenci kimliği tam sayı olmalı')
    .positive('Öğrenci kimliği pozitif olmalı'),
  { message: 'memberIds dizi olmalı' },
).max(1000, 'En fazla 1000 öğrenci seçilebilir');

const createSchema = z.object({ name: groupName, memberIds: memberIds.default([]) });
const updateSchema = z.object({ name: groupName.optional(), memberIds: memberIds.optional() });
const randomSchema = z.object({
  size: z.number({ message: 'Grup boyutu sayı olmalı' }).int('Grup boyutu tam sayı olmalı')
    .min(2, 'Grup en az 2 kişilik olmalı').max(50, 'Grup en fazla 50 kişilik olabilir'),
  // true: mevcut tüm gruplar silinip herkes yeniden dağıtılır; false: yalnızca grupsuz öğrenciler
  replace: z.boolean({ message: 'replace true/false olmalı' }).default(false),
});

async function groupsResponse(db, assignment) {
  return {
    isGroup: assignment.is_group,
    groups: await loadGroups(db, assignment.id),
    ungroupedStudents: await ungroupedStudents(db, assignment),
  };
}

async function inTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw mapGroupError(err);
  } finally {
    client.release();
  }
}

async function findGroup(db, assignmentId, groupId) {
  const { rows: [group] } = await db.query(
    'SELECT id, name FROM assignment_groups WHERE id = $1 AND assignment_id = $2',
    [groupId, assignmentId],
  );
  if (!group) throw new AppError(404, 'NOT_FOUND', 'Grup bulunamadı');
  return group;
}

const groupOf = async (db, assignmentId, groupId) => (await loadGroups(db, assignmentId))
  .find((g) => g.id === groupId);

router.get(
  '/:id/groups',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParams }),
  async (req, res) => {
    res.status(200).json(await groupsResponse(pool, req.assignment));
  },
);

router.post(
  '/:id/groups',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParams, body: createSchema }),
  async (req, res) => {
    assertGroupAssignment(req.assignment);
    const id = await inTransaction(async (client) => {
      const { rows: [row] } = await client.query(
        'INSERT INTO assignment_groups (assignment_id, name) VALUES ($1, $2) RETURNING id',
        [req.assignment.id, req.body.name],
      );
      await setMembers(client, req.assignment, row.id, req.body.memberIds);
      return row.id;
    });
    res.status(201).json({ group: await groupOf(pool, req.assignment.id, id) });
  },
);

// Rastgele N kişilik gruplar: "Grup 1", "Grup 2"… (mevcut adlarla çakışmayan ilk numaralar)
router.post(
  '/:id/groups/random',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParams, body: randomSchema }),
  async (req, res) => {
    assertGroupAssignment(req.assignment);
    const { size, replace } = req.body;
    const assignment = req.assignment;
    const created = await inTransaction(async (client) => {
      if (replace) {
        const { rowCount } = await client.query(
          `SELECT 1 FROM submissions s JOIN assignment_groups gr ON gr.id = s.group_id
            WHERE gr.assignment_id = $1 LIMIT 1`,
          [assignment.id],
        );
        if (rowCount > 0) {
          throw new AppError(409, 'GROUP_HAS_SUBMISSIONS', 'Teslim yapmış gruplar olduğu için gruplar yeniden dağıtılamaz');
        }
        await client.query('DELETE FROM assignment_groups WHERE assignment_id = $1', [assignment.id]);
      }
      const students = await ungroupedStudents(client, assignment);
      if (students.length === 0) {
        throw new AppError(409, 'NO_UNGROUPED_STUDENTS', 'Gruba eklenecek öğrenci yok');
      }
      const { rows: names } = await client.query('SELECT name FROM assignment_groups WHERE assignment_id = $1', [assignment.id]);
      const used = new Set(names.map((n) => n.name));
      let n = 0;
      const nextName = () => {
        do { n += 1; } while (used.has(`Grup ${n}`));
        return `Grup ${n}`;
      };
      const ids = [];
      for (const members of splitIntoGroups(students.map((s) => s.id), size)) {
        const { rows: [row] } = await client.query(
          'INSERT INTO assignment_groups (assignment_id, name) VALUES ($1, $2) RETURNING id',
          [assignment.id, nextName()],
        );
        await setMembers(client, assignment, row.id, members);
        ids.push(row.id);
      }
      return ids;
    });
    res.status(201).json({ createdCount: created.length, ...(await groupsResponse(pool, assignment)) });
  },
);

router.patch(
  '/:id/groups/:groupId',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: groupParams, body: updateSchema }),
  async (req, res) => {
    assertGroupAssignment(req.assignment);
    const { groupId } = req.params;
    await inTransaction(async (client) => {
      await findGroup(client, req.assignment.id, groupId);
      if (req.body.name !== undefined) {
        await client.query('UPDATE assignment_groups SET name = $2 WHERE id = $1', [groupId, req.body.name]);
      }
      if (req.body.memberIds !== undefined) await setMembers(client, req.assignment, groupId, req.body.memberIds);
    });
    res.status(200).json({ group: await groupOf(pool, req.assignment.id, groupId) });
  },
);

router.delete(
  '/:id/groups/:groupId',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: groupParams }),
  async (req, res) => {
    const hasSubmissions = () => new AppError(409, 'GROUP_HAS_SUBMISSIONS', 'Teslim yapmış grup silinemez');
    await findGroup(pool, req.assignment.id, req.params.groupId);
    try {
      await pool.query('DELETE FROM assignment_groups WHERE id = $1', [req.params.groupId]);
    } catch (err) {
      // Teslimler grubu RESTRICT FK ile korur
      if (err && err.code === '23503') throw hasSubmissions();
      throw err;
    }
    res.status(204).end();
  },
);

// Öğrencinin bu ödevdeki grubu (grup ödevi değilse ya da grupta değilse group: null)
router.get(
  '/:id/my-group',
  authenticate,
  requireEnrollment('assignment'),
  validate({ params: idParams }),
  async (req, res) => {
    let group = null;
    if (req.assignment.is_group) {
      const { rows: [row] } = await pool.query('SELECT group_of($1, $2) AS id', [req.assignment.id, req.user.id]);
      if (row.id !== null) {
        const g = await groupOf(pool, req.assignment.id, row.id);
        // Öğrenciye diğer üyelerin e-postası gösterilmez
        group = { id: g.id, name: g.name, members: g.members.map((m) => ({ id: m.id, fullName: m.fullName })) };
      }
    }
    res.status(200).json({ isGroup: req.assignment.is_group, group });
  },
);

module.exports = router;
