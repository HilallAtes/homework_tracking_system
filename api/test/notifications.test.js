const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { notify } = require('../src/notifications/notify');

const DOMAIN = '@notif-test.local';

async function cleanup() {
  // notifications satırları kullanıcıyla birlikte silinir (CASCADE)
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%${DOMAIN}`]);
}

async function createUser(name, role = 'student') {
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, password_hash, role)
     VALUES ($1, $2, 'h', $3) RETURNING id, email, full_name, role, is_active, created_at`,
    [`${name}${DOMAIN}`, name, role],
  );
  return { ...row, token: signToken(row).token };
}

const auth = (user) => ({ Authorization: `Bearer ${user.token}` });
const list = (user, query = '') => request(app).get(`/api/notifications${query}`).set(auth(user));

let ali;
let ayse;

beforeEach(async () => {
  await cleanup();
  ali = await createUser('ali');
  ayse = await createUser('ayse');
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('notify()', () => {
  test('her alıcıya bir bildirim ekler ve eklenen sayıyı döner', async () => {
    const n = await notify([ali.id, ayse.id], 'assignment_published', 'Yeni ödev: Ödev 1', 12);
    expect(n).toBe(2);
    const res = await list(ali);
    expect(res.body.items).toEqual([{
      id: expect.any(Number),
      kind: 'assignment_published',
      title: 'Yeni ödev: Ödev 1',
      relatedId: 12,
      isRead: false,
      readAt: null,
      createdAt: expect.stringMatching(/Z$/),
    }]);
  });

  test('boş dizi hiçbir şey yapmaz', async () => {
    expect(await notify([], 'grade_posted', 'Notunuz girildi', 1)).toBe(0);
  });

  test('aynı id iki kez verilirse tek bildirim gider', async () => {
    expect(await notify([ali.id, ali.id, String(ali.id)], 'grade_posted', 'Notunuz girildi', 5)).toBe(1);
  });

  test('var olmayan kullanıcı atlanır, diğerleri yine bildirim alır', async () => {
    expect(await notify([ali.id, 999999999], 'grade_posted', 'Notunuz girildi', 5)).toBe(1);
  });

  test.each([
    ['bilinmeyen tür', [1], 'unknown_kind', 'Başlık'],
    ['boş başlık', [1], 'grade_posted', '   '],
    ['userIds dizi değil', null, 'grade_posted', 'Başlık'],
  ])('hata fırlatmaz: %s', async (_, ids, kind, title) => {
    await expect(notify(ids && [ali.id], kind, title, 1)).resolves.toBe(0);
  });

  test('veritabanı hatasında da fırlatmaz', async () => {
    const brokenDb = { query: async () => { throw new Error('bağlantı koptu'); } };
    await expect(notify([ali.id], 'grade_posted', 'Başlık', 1, { db: brokenDb })).resolves.toBe(0);
  });

  test('deadline_reminder aynı öğrenciye aynı ödev için ikinci kez eklenmez', async () => {
    expect(await notify([ali.id], 'deadline_reminder', 'Teslime 24 saat kaldı', 12)).toBe(1);
    expect(await notify([ali.id, ayse.id], 'deadline_reminder', 'Teslime 24 saat kaldı', 12)).toBe(1);
    expect(await notify([ali.id], 'deadline_reminder', 'Teslime 24 saat kaldı', 13)).toBe(1);
  });

  test('diğer türler tekrar gönderilebilir (not güncellenince yeni bildirim)', async () => {
    await notify([ali.id], 'grade_posted', 'Notunuz girildi', 5);
    expect(await notify([ali.id], 'grade_posted', 'Notunuz güncellendi', 5)).toBe(1);
  });
});

describe('GET /api/notifications', () => {
  test('yalnızca kendi bildirimlerini, en yeni önce döner', async () => {
    await notify([ali.id], 'assignment_published', 'Birinci', 1);
    await notify([ali.id], 'assignment_published', 'İkinci', 2);
    await notify([ayse.id], 'assignment_published', 'Ayşe için', 3);

    const res = await list(ali);
    expect(res.status).toBe(200);
    expect(res.body.items.map((n) => n.title)).toEqual(['İkinci', 'Birinci']);
    expect(res.body).toMatchObject({ page: 1, pageSize: 20, total: 2, unreadCount: 2 });
  });

  test('?unread=true yalnızca okunmamışları döner', async () => {
    await notify([ali.id], 'grade_posted', 'Okunacak', 1);
    await notify([ali.id], 'grade_posted', 'Okunmayacak', 2);
    const first = (await list(ali)).body.items.find((n) => n.title === 'Okunacak');
    await request(app).patch(`/api/notifications/${first.id}/read`).set(auth(ali));

    const res = await list(ali, '?unread=true');
    expect(res.body.items.map((n) => n.title)).toEqual(['Okunmayacak']);
    expect(res.body).toMatchObject({ total: 1, unreadCount: 1 });
  });

  test('sayfalama', async () => {
    for (let i = 1; i <= 5; i += 1) await notify([ali.id], 'grade_posted', `Bildirim ${i}`, i);
    const res = await list(ali, '?page=2&pageSize=2');
    expect(res.body.items.map((n) => n.title)).toEqual(['Bildirim 3', 'Bildirim 2']);
    expect(res.body).toMatchObject({ page: 2, pageSize: 2, total: 5 });
  });

  test('geçersiz sorgu → 400', async () => {
    const res = await list(ali, '?pageSize=500');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('token yoksa 401', async () => {
    const res = await request(app).get('/api/notifications');
    expect(res.status).toBe(401);
  });
});

describe('PATCH /api/notifications/:id/read', () => {
  let notification;

  beforeEach(async () => {
    await notify([ali.id], 'grade_posted', 'Notunuz girildi', 5);
    [notification] = (await list(ali)).body.items;
  });

  test('okundu işaretler', async () => {
    const res = await request(app).patch(`/api/notifications/${notification.id}/read`).set(auth(ali));
    expect(res.status).toBe(200);
    expect(res.body.notification).toMatchObject({ id: notification.id, isRead: true, readAt: expect.any(String) });
  });

  test('ikinci kez işaretlemek ilk okunma zamanını değiştirmez', async () => {
    const first = await request(app).patch(`/api/notifications/${notification.id}/read`).set(auth(ali));
    const second = await request(app).patch(`/api/notifications/${notification.id}/read`).set(auth(ali));
    expect(second.status).toBe(200);
    expect(second.body.notification.readAt).toBe(first.body.notification.readAt);
  });

  test('başkasının bildirimi → 403 ve değişmez', async () => {
    const res = await request(app).patch(`/api/notifications/${notification.id}/read`).set(auth(ayse));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect((await list(ali)).body.unreadCount).toBe(1);
  });

  test('olmayan bildirim → 404', async () => {
    const res = await request(app).patch('/api/notifications/999999999/read').set(auth(ali));
    expect(res.status).toBe(404);
  });

  test('sayı olmayan id → 400', async () => {
    const res = await request(app).patch('/api/notifications/abc/read').set(auth(ali));
    expect(res.status).toBe(400);
  });
});

describe('PATCH /api/notifications/read-all', () => {
  test('yalnızca kendi okunmamışlarını işaretler', async () => {
    await notify([ali.id, ayse.id], 'assignment_published', 'Yeni ödev', 1);
    await notify([ali.id], 'assignment_published', 'Yeni ödev 2', 2);

    const res = await request(app).patch('/api/notifications/read-all').set(auth(ali));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ updated: 2 });
    expect((await list(ali)).body.unreadCount).toBe(0);
    expect((await list(ayse)).body.unreadCount).toBe(1);
  });

  test('okunmamış yoksa 0 döner', async () => {
    const res = await request(app).patch('/api/notifications/read-all').set(auth(ali));
    expect(res.body).toEqual({ updated: 0 });
  });
});
