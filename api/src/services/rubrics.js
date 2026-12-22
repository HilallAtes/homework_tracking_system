// Dereceli puanlama anahtarı (rubrik): şemalar, nesne dönüşümleri ve ortak sorgular.
// Kural: ölçütlerin azami puanları toplamı ödevin maxPoints değerine eşit olmalıdır.
// Puanlar NUMERIC(6,2) saklanır; toplam karşılaştırmaları kuruş (×100) cinsinden tam sayıyla yapılır.
const { z } = require('zod');
const { pool } = require('../db');

const MAX_CRITERIA = 50;
const MAX_LEVELS = 10;

const cents = (n) => Math.round(Number(n) * 100);
const twoDecimals = (p) => Math.abs(p * 100 - Math.round(p * 100)) < 1e-6;

const pointsField = (label) => z.number({ message: `${label} sayı olmalı` })
  .min(0, `${label} negatif olamaz`)
  .max(9999.99, `${label} en fazla 9999.99 olabilir`)
  .refine(twoDecimals, `${label} en fazla 2 ondalık olabilir`);

const levelSchema = z.object({
  label: z.string({ message: 'Düzey adı metin olmalı' }).trim()
    .min(1, 'Düzey adı boş olamaz').max(100, 'Düzey adı en fazla 100 karakter olabilir'),
  points: pointsField('Düzey puanı'),
});

const criterionSchema = z.object({
  title: z.string({ message: 'Ölçüt başlığı metin olmalı' }).trim()
    .min(1, 'Ölçüt başlığı boş olamaz').max(200, 'Ölçüt başlığı en fazla 200 karakter olabilir'),
  description: z.string().trim().max(1000, 'Açıklama en fazla 1000 karakter olabilir').default(''),
  maxPoints: pointsField('Ölçüt puanı').refine((p) => p > 0, 'Ölçüt puanı 0\'dan büyük olmalı'),
  levels: z.array(levelSchema).max(MAX_LEVELS, `En fazla ${MAX_LEVELS} düzey olabilir`).default([]),
}).superRefine((c, ctx) => {
  c.levels.forEach((l, i) => {
    if (cents(l.points) > cents(c.maxPoints)) {
      ctx.addIssue({ code: 'custom', path: ['levels', i, 'points'], message: 'Düzey puanı ölçüt puanını aşamaz' });
    }
  });
});

// PUT /assignments/:id/rubric — boş dizi rubriği kaldırır
const rubricBodySchema = z.object({
  criteria: z.array(criterionSchema, { message: 'criteria dizi olmalı' })
    .max(MAX_CRITERIA, `En fazla ${MAX_CRITERIA} ölçüt olabilir`),
});

// PUT /submissions/:id/grade içindeki isteğe bağlı rubricScores
const rubricScoresSchema = z.array(z.object({
  criterionId: z.number({ message: 'criterionId sayı olmalı' }).int('criterionId tam sayı olmalı')
    .positive('criterionId pozitif olmalı'),
  points: pointsField('Puan'),
  comment: z.string().trim().max(1000, 'Yorum en fazla 1000 karakter olabilir').default(''),
})).min(1, 'En az bir ölçüt puanı gerekli').superRefine((list, ctx) => {
  const seen = new Set();
  list.forEach((s, i) => {
    if (seen.has(s.criterionId)) {
      ctx.addIssue({ code: 'custom', path: [i, 'criterionId'], message: 'Aynı ölçüt birden fazla kez puanlanamaz' });
    }
    seen.add(s.criterionId);
  });
});

// rubric_criteria satırı → "RubricCriterion"
function formatCriterion(row) {
  return {
    id: row.id,
    position: row.position,
    title: row.title,
    description: row.description,
    maxPoints: Number(row.max_points),
    levels: (row.levels || []).map((l) => ({ label: l.label, points: Number(l.points) })),
  };
}

// Ödevin rubriği (ölçütler sıralı). inUse: en az bir not rubrikle girildiyse true.
async function loadRubric(assignmentId, db = pool) {
  const { rows } = await db.query(
    'SELECT * FROM rubric_criteria WHERE assignment_id = $1 ORDER BY position',
    [assignmentId],
  );
  const { rows: [{ in_use: inUse }] } = await db.query(
    `SELECT EXISTS (
       SELECT 1 FROM grade_rubric_scores s JOIN rubric_criteria c ON c.id = s.criterion_id
        WHERE c.assignment_id = $1
     ) AS in_use`,
    [assignmentId],
  );
  const criteria = rows.map(formatCriterion);
  return {
    assignmentId,
    totalPoints: criteria.reduce((sum, c) => sum + cents(c.maxPoints), 0) / 100,
    inUse,
    criteria,
  };
}

// Not kimlikleri → Map(gradeId → [{ criterionId, points, comment }]) (ölçüt sırasıyla)
async function loadRubricScores(gradeIds, db = pool) {
  const map = new Map();
  const ids = gradeIds.filter((id) => id != null);
  if (ids.length === 0) return map;
  const { rows } = await db.query(
    `SELECT s.grade_id, s.criterion_id, s.points, s.comment
       FROM grade_rubric_scores s JOIN rubric_criteria c ON c.id = s.criterion_id
      WHERE s.grade_id = ANY($1::int[])
      ORDER BY s.grade_id, c.position`,
    [ids],
  );
  for (const r of rows) {
    if (!map.has(r.grade_id)) map.set(r.grade_id, []);
    map.get(r.grade_id).push({ criterionId: r.criterion_id, points: Number(r.points), comment: r.comment });
  }
  return map;
}

// Grade nesnesine rubricScores ekler (rubriksiz notta boş dizi)
function withRubricScores(grade, map) {
  if (!grade) return grade;
  return { ...grade, rubricScores: map.get(grade.id) || [] };
}

module.exports = {
  cents,
  rubricBodySchema,
  rubricScoresSchema,
  formatCriterion,
  loadRubric,
  loadRubricScores,
  withRubricScores,
};
