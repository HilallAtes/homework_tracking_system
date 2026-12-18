// Dış kaynak yanıtları için basit bellek içi önbellek.
// - Süresi dolmamış kayıt doğrudan döner (dış servise gidilmez).
// - Aynı anahtar için süren istek paylaşılır (aynı anda gelen 30 öğrenci tek istek üretir).
// - Dış servis hata verirse süresi dolmuş eski kayıt "stale" işaretiyle döner.
class TtlCache {
  constructor({ maxEntries = 200, now = () => Date.now() } = {}) {
    this.maxEntries = maxEntries;
    this.now = now;
    this.entries = new Map();
    this.inflight = new Map();
  }

  async get(key, ttlMs, loader) {
    const hit = this.entries.get(key);
    if (hit && hit.expiresAt > this.now()) {
      return { value: hit.value, fetchedAt: hit.fetchedAt, stale: false };
    }

    if (!this.inflight.has(key)) {
      const p = (async () => {
        try {
          const value = await loader();
          const fetchedAt = new Date(this.now()).toISOString();
          this.set(key, { value, fetchedAt, expiresAt: this.now() + ttlMs });
          return { value, fetchedAt, stale: false };
        } catch (err) {
          if (hit) return { value: hit.value, fetchedAt: hit.fetchedAt, stale: true };
          throw err;
        } finally {
          this.inflight.delete(key);
        }
      })();
      this.inflight.set(key, p);
    }
    return this.inflight.get(key);
  }

  set(key, entry) {
    this.entries.delete(key);
    this.entries.set(key, entry);
    while (this.entries.size > this.maxEntries) {
      this.entries.delete(this.entries.keys().next().value);
    }
  }

  clear() {
    this.entries.clear();
    this.inflight.clear();
  }
}

module.exports = { TtlCache };
