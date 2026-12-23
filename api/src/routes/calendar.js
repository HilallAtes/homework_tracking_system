// Takvim uçları: ay görünümü için olay listesi, tek seferlik .ics indirme ve gizli abonelik
// bağlantısı (Google Takvim / Outlook / Apple Takvim "URL ile abone ol").
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireRole, validate } = require('../middleware');
const {
  listCalendarEvents,
  buildUserCalendar,
  rotateFeedToken,
  findFeedUser,
  feedPath,
  feedUrl,
} = require('../services/calendar');

const router = express.Router();
const DAY = 24 * 3600 * 1000;
const MAX_RANGE_DAYS = 400;

const dateParam = z.string().datetime({ offset: true, message: 'Geçerli bir ISO 8601 tarih olmalı' })
  .transform((s) => new Date(s));

const rangeSchema = z.object({
  from: dateParam.optional(),
  to: dateParam.optional(),
}).transform(({ from, to }, ctx) => {
  // Varsayılan: 31 gün öncesinden 62 gün sonrasına
  const now = Date.now();
  const start = from ?? new Date((to ? to.getTime() : now) - 31 * DAY);
  const end = to ?? new Date(start.getTime() + 93 * DAY);
  if (end <= start) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'to, from tarihinden sonra olmalı' });
    return z.NEVER;
  }
  if (end - start > MAX_RANGE_DAYS * DAY) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: `Aralık en fazla ${MAX_RANGE_DAYS} gün olabilir` });
    return z.NEVER;
  }
  return { from: start, to: end };
});

const feedParamSchema = z.object({ token: z.string().max(128) });

const calendarRoles = requireRole('student', 'instructor');

function sendIcs(res, body, { download = false } = {}) {
  res.status(200)
    .set('Content-Type', 'text/calendar; charset=utf-8')
    .set('Cache-Control', 'private, no-store')
    .set('X-Content-Type-Options', 'nosniff');
  if (download) res.set('Content-Disposition', 'attachment; filename="odev-takvimi.ics"');
  else res.set('Content-Disposition', 'inline; filename="odev-takvimi.ics"');
  res.send(body);
}

/* ---------- Abonelik akışı için basit hız sınırı ----------
 * Token 256 bit olduğundan tahmin edilemez; sınır yalnızca kötüye kullanımı (tarama, aşırı
 * yoklama) keser. Nginx X-Real-IP'yi her istekte kendisi yazar; doğrudan erişimde req.ip.
 */
const FEED_WINDOW_MS = 15 * 60 * 1000;
const FEED_MAX_REQUESTS = 120;
const feedHits = new Map();

function feedRateLimit(req, res, next) {
  const key = req.get('x-real-ip') || req.ip || 'unknown';
  const now = Date.now();
  let entry = feedHits.get(key);
  if (!entry || now - entry.start >= FEED_WINDOW_MS) {
    if (feedHits.size > 10000) {
      for (const [k, v] of feedHits) if (now - v.start >= FEED_WINDOW_MS) feedHits.delete(k);
    }
    entry = { start: now, count: 0 };
    feedHits.set(key, entry);
  }
  entry.count += 1;
  if (entry.count > FEED_MAX_REQUESTS) {
    res.set('Retry-After', String(Math.ceil((entry.start + FEED_WINDOW_MS - now) / 1000)));
    throw new AppError(429, 'TOO_MANY_REQUESTS', 'Çok fazla istek; lütfen daha sonra tekrar deneyin');
  }
  return next();
}
feedRateLimit.reset = () => feedHits.clear();

// Gizli abonelik bağlantısı: Authorization başlığı yok, kimlik URL'deki token'dır
router.get('/feed/:token.ics', feedRateLimit, validate({ params: feedParamSchema }), async (req, res) => {
  const user = await findFeedUser(pool, req.params.token);
  if (!user || !['student', 'instructor'].includes(user.role)) {
    throw new AppError(404, 'NOT_FOUND', 'Takvim bulunamadı');
  }
  sendIcs(res, await buildUserCalendar(pool, user));
});

router.get('/export.ics', authenticate, calendarRoles, async (req, res) => {
  sendIcs(res, await buildUserCalendar(pool, req.user), { download: true });
});

router.get('/feed-token', authenticate, calendarRoles, async (req, res) => {
  const { rows: [row] } = await pool.query(
    'SELECT created_at, last_used_at FROM calendar_feed_tokens WHERE user_id = $1',
    [req.user.id],
  );
  res.status(200).json({
    active: Boolean(row),
    createdAt: row ? row.created_at.toISOString() : null,
    lastUsedAt: row?.last_used_at ? row.last_used_at.toISOString() : null,
  });
});

// Oluşturur ya da yeniler; eski bağlantı hemen geçersiz olur. Bağlantı yalnızca bu yanıtta görünür.
router.post('/feed-token', authenticate, calendarRoles, async (req, res) => {
  const { token, createdAt } = await rotateFeedToken(pool, req.user.id);
  res.status(201).json({ url: feedUrl(token), path: feedPath(token), createdAt });
});

router.delete('/feed-token', authenticate, calendarRoles, async (req, res) => {
  await pool.query('DELETE FROM calendar_feed_tokens WHERE user_id = $1', [req.user.id]);
  res.status(204).end();
});

router.get('/', authenticate, calendarRoles, validate({ query: rangeSchema }), async (req, res) => {
  const { from, to } = req.query;
  const items = await listCalendarEvents(pool, req.user, { from, to });
  res.status(200).json({ from: from.toISOString(), to: to.toISOString(), items });
});

module.exports = router;
module.exports.feedRateLimit = feedRateLimit;
