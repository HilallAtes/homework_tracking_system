// Demo ödevleri (docs/is-bolumu.pdf §2.6): her derste biri geçmiş, biri açık, biri taslak;
// CEN317'nin geçmiş ödevinde bir öğrenciye ek süre.
// Seed her API açılışında çalışır: ödev (ders + başlık) zaten varsa dokunulmaz, böylece
// tarihleri ve öğrencilerin teslimleri her yeniden başlatmada sıfırlanmaz.
// Teslim ve not seed'lenmez (dosyaları diskte olmazdı); demoda arayüzden yüklenir.

const DAY = 24 * 3600 * 1000;

const SEED_ASSIGNMENTS = {
  CEN317: [
    {
      title: 'Ödev 1 — Gereksinim Analizi',
      description: 'Projenizin SRS belgesini hazırlayın (kullanım senaryoları, işlevsel ve işlevsel olmayan gereksinimler).',
      dueInDays: -7,
      weight: 20,
      allowedExtensions: ['pdf', 'docx'],
      latePolicy: 'penalty',
      lateWindowHours: 24,
      latePenaltyPercent: 10,
      published: true,
      extensionFor: { email: 'elif.sahin@ogr.edu.tr', dueInDays: 3 },
    },
    {
      title: 'Ödev 2 — Tasarım Belgesi',
      description: 'UML sınıf ve sıralama diyagramlarıyla sistem tasarımı.',
      dueInDays: 10,
      weight: 30,
      allowedExtensions: ['pdf', 'zip'],
      published: true,
    },
    {
      title: 'Ödev 3 — Test Planı',
      description: 'Birim ve entegrasyon test planı (taslak).',
      dueInDays: 24,
      weight: 20,
      allowedExtensions: ['pdf'],
      published: false,
    },
  ],
  CEN304: [
    {
      title: 'Ödev 1 — ER Diyagramı',
      description: 'Kütüphane sistemi için ER diyagramı ve ilişkisel şema.',
      dueInDays: -5,
      weight: 25,
      allowedExtensions: ['pdf', 'png'],
      published: true,
    },
    {
      title: 'Ödev 2 — SQL Sorguları',
      description: 'Verilen şema üzerinde 10 sorgu; sorgular ve çıktıları tek dosyada.',
      dueInDays: 7,
      weight: 25,
      allowedExtensions: ['pdf', 'zip'],
      latePolicy: 'penalty',
      lateWindowHours: 48,
      latePenaltyPercent: 20,
      published: true,
    },
    {
      title: 'Ödev 3 — Normalizasyon',
      description: '3NF ve BCNF çözümlemesi (taslak).',
      dueInDays: 21,
      weight: 20,
      allowedExtensions: ['pdf'],
      published: false,
    },
  ],
};

module.exports = async (client) => {
  const now = Date.now();

  for (const [code, assignments] of Object.entries(SEED_ASSIGNMENTS)) {
    const { rows: [course] } = await client.query('SELECT id FROM courses WHERE code = $1 ORDER BY id LIMIT 1', [code]);
    if (!course) continue;

    for (const a of assignments) {
      const { rowCount } = await client.query(
        'SELECT 1 FROM assignments WHERE course_id = $1 AND title = $2',
        [course.id, a.title],
      );
      if (rowCount > 0) continue;

      const dueAt = new Date(now + a.dueInDays * DAY);
      const { rows: [row] } = await client.query(
        `INSERT INTO assignments (course_id, title, description, due_at, weight, allowed_extensions,
                                  late_policy, late_window_hours, late_penalty_percent,
                                  is_published, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id, due_at`,
        [
          course.id, a.title, a.description, dueAt, a.weight, a.allowedExtensions,
          a.latePolicy || 'closed', a.lateWindowHours || 0, a.latePenaltyPercent || 0,
          a.published, a.published ? new Date(Math.min(now, dueAt.getTime()) - 7 * DAY) : null,
        ],
      );

      if (a.extensionFor) {
        const { rows: [student] } = await client.query('SELECT id FROM users WHERE email = $1', [a.extensionFor.email]);
        if (student) {
          await client.query(
            `INSERT INTO extensions (assignment_id, student_id, new_due_at) VALUES ($1, $2, $3)
             ON CONFLICT (assignment_id, student_id) DO NOTHING`,
            [row.id, student.id, new Date(now + a.extensionFor.dueInDays * DAY)],
          );
        }
      }
    }
  }
};
