const { pool } = require('../src/db');
const { sendDeadlineReminders, startCron } = require('../src/notifications/cron');
const { outbox, clearOutbox } = require('../src/mail/mailer');

const DOMAIN = '@cron-test.local';
const NOW = new Date('2026-11-01T12:00:00.000Z');
const hours = (h) => new Date(NOW.getTime() + h * 3600 * 1000);

async function cleanup() {
  await pool.query("DELETE FROM submissions WHERE assignment_id IN (SELECT a.id FROM assignments a JOIN courses c ON c.id = a.course_id WHERE c.code = 'CRONTEST')");
  await pool.query("DELETE FROM courses WHERE code = 'CRONTEST'");
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%${DOMAIN}`]);
}

async function createUser(name, { role = 'student', isActive = true } = {}) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, password_hash, role, is_active)
     VALUES ($1, $2, 'h', $3, $4) RETURNING *`,
    [`${name}${DOMAIN}`, name, role, isActive],
  );
  return row;
}

async function createAssignment(dueAt, { title = 'Ödev', isPublished = true } = {}) {
  const { rows: [row] } = await pool.query(
    'INSERT INTO assignments (course_id, title, due_at, is_published) VALUES ($1, $2, $3, $4) RETURNING *',
    [course.id, title, dueAt, isPublished],
  );
  return row;
}

const reminders = async () => (await pool.query(
  `SELECT n.user_id, n.related_id, n.title FROM notifications n JOIN users u ON u.id = n.user_id
   WHERE n.kind = 'deadline_reminder' AND u.email LIKE $1 ORDER BY n.related_id, n.user_id`,
  [`%${DOMAIN}`],
)).rows;

let course;
let ali;
let ayse;

beforeEach(async () => {
  await cleanup();
  clearOutbox();
  const instructor = await createUser('egitmen', { role: 'instructor' });
  ali = await createUser('ali');
  ayse = await createUser('ayse');
  ({ rows: [course] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('CRONTEST', 'Ders', '2026 Güz', $1, 'CRONTST1') RETURNING *`, [instructor.id]));
  await pool.query(
    'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)', [course.id, ali.id, ayse.id]);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

test('teslimine 24 saatten az kalan ödev için kayıtlı öğrencilere bildirim gider', async () => {
  const a = await createAssignment(hours(10), { title: 'Ödev 1' });
  expect(await sendDeadlineReminders(NOW)).toBe(2);
  expect(await reminders()).toEqual([
    { user_id: ali.id, related_id: a.id, title: 'Teslime 24 saatten az kaldı: Ödev 1' },
    { user_id: ayse.id, related_id: a.id, title: 'Teslime 24 saatten az kaldı: Ödev 1' },
  ]);
});

test('aynı öğrenciye aynı ödev için ikinci kez bildirim gitmez', async () => {
  await createAssignment(hours(10));
  expect(await sendDeadlineReminders(NOW)).toBe(2);
  expect(await sendDeadlineReminders(hours(1))).toBe(0);
  expect(await sendDeadlineReminders(hours(2))).toBe(0);
  expect(await reminders()).toHaveLength(2);
});

test('teslim etmiş öğrenci bildirim almaz', async () => {
  const a = await createAssignment(hours(5));
  await pool.query('INSERT INTO submissions (assignment_id, student_id) VALUES ($1, $2)', [a.id, ali.id]);
  expect(await sendDeadlineReminders(NOW)).toBe(1);
  expect((await reminders()).map((r) => r.user_id)).toEqual([ayse.id]);
});

test('pasif hesaba bildirim gitmez', async () => {
  await pool.query('UPDATE users SET is_active = false WHERE id = $1', [ayse.id]);
  await createAssignment(hours(5));
  expect(await sendDeadlineReminders(NOW)).toBe(1);
});

test.each([
  ['teslimine 24 saatten fazla var', 25, true],
  ['tam 24 saat sonra (sınır dahil)', 24, true],
  ['teslim tarihi geçmiş', -1, true],
  ['tam şu an (sınır hariç)', 0, true],
  ['taslak ödev', 5, false],
])('%s', async (name, h, isPublished) => {
  await createAssignment(hours(h), { isPublished });
  const expected = name.startsWith('tam 24') ? 2 : 0;
  expect(await sendDeadlineReminders(NOW)).toBe(expected);
});

test('saat ilerledikçe pencereye giren ödev sonraki çalışmada yakalanır', async () => {
  await createAssignment(hours(30));
  expect(await sendDeadlineReminders(NOW)).toBe(0);
  expect(await sendDeadlineReminders(hours(6))).toBe(2);
});

test('birden fazla ödev ayrı ayrı bildirilir', async () => {
  await createAssignment(hours(3), { title: 'Ödev A' });
  await createAssignment(hours(20), { title: 'Ödev B' });
  expect(await sendDeadlineReminders(NOW)).toBe(4);
});

const mailsTo = () => outbox.map((m) => m.to).sort();

test('bildirimle birlikte teslim etmemiş öğrencilere e-posta hatırlatması gider', async () => {
  const a = await createAssignment(hours(10), { title: 'Ödev 1' });
  await pool.query(
    'INSERT INTO submissions (assignment_id, student_id) VALUES ($1, $2)', [a.id, ayse.id]);
  await sendDeadlineReminders(NOW);
  expect(mailsTo()).toEqual([`ali${DOMAIN}`]);
  expect(outbox[0].subject).toBe('Teslime 24 saatten az kaldı: Ödev 1');
  expect(outbox[0].text).toContain('CRONTEST Ders');
  expect(outbox[0].text).toContain(`/assignments/${a.id}`);
});

test('e-posta hatırlatması aynı ödev için ikinci kez gitmez', async () => {
  await createAssignment(hours(10));
  await sendDeadlineReminders(NOW);
  await sendDeadlineReminders(hours(1));
  expect(mailsTo()).toEqual([`ali${DOMAIN}`, `ayse${DOMAIN}`]);
});

test('REMINDER_EMAILS_ENABLED=false iken yalnızca uygulama içi bildirim gider', async () => {
  process.env.REMINDER_EMAILS_ENABLED = 'false';
  try {
    await createAssignment(hours(10));
    expect(await sendDeadlineReminders(NOW)).toBe(2);
    expect(outbox).toHaveLength(0);
  } finally {
    delete process.env.REMINDER_EMAILS_ENABLED;
  }
});

test('startCron saat başı zamanlanmış bir görev döner', async () => {
  const task = startCron();
  try {
    expect(task.getNextRun().getMinutes()).toBe(0);
  } finally {
    await task.destroy();
  }
});
