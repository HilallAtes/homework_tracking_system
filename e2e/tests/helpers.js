// Seed hesapları (db/seed/01-users-courses.js). Şifre SEED_PASSWORD, varsayılan gizli1234.
const PASSWORD = process.env.SEED_PASSWORD || 'gizli1234';

const ACCOUNTS = {
  admin: 'admin@ogr.edu.tr',
  instructor: 'ayse.demir@ogr.edu.tr', // CEN317'nin eğitmeni
  otherInstructor: 'mehmet.kaya@ogr.edu.tr', // CEN304'ün eğitmeni
  studentA: 'ali.yilmaz@ogr.edu.tr', // CEN317 + CEN304
  studentB: 'can.oz@ogr.edu.tr', // CEN317 + CEN304
  studentC: 'elif.sahin@ogr.edu.tr', // yalnızca CEN317
};

// Giriş yapar, { token, user, headers } döner
async function login(request, who) {
  const email = ACCOUNTS[who] || who;
  const res = await request.post('/api/auth/login', { data: { email, password: PASSWORD } });
  if (!res.ok()) throw new Error(`${email} giriş yapamadı: ${res.status()} ${await res.text()}`);
  const body = await res.json();
  return { ...body, headers: { Authorization: `Bearer ${body.token}` } };
}

module.exports = { ACCOUNTS, PASSWORD, login };
