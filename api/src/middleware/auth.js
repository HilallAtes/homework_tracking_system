const jwt = require('jsonwebtoken');
const { pool } = require('../db');
const { AppError } = require('../errors');

function getJwtSecret() {
  return process.env.JWT_SECRET || 'dev-secret';
}

function getJwtExpiresIn() {
  return process.env.JWT_EXPIRES_IN || '8h';
}

function formatUser(row) {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    isActive: row.is_active,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

function signToken(user) {
  const token = jwt.sign(
    { sub: user.id, role: user.role },
    getJwtSecret(),
    { expiresIn: getJwtExpiresIn() },
  );
  const decoded = jwt.decode(token);
  const expiresAt = new Date(decoded.exp * 1000).toISOString();
  return { token, expiresAt };
}

async function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') {
    throw new AppError(401, 'UNAUTHORIZED', 'Oturum açmanız gerekiyor');
  }

  const match = header.match(/^Bearer\s+(\S+)$/i);
  if (!match) {
    throw new AppError(401, 'UNAUTHORIZED', 'Geçersiz yetkilendirme başlığı');
  }

  let payload;
  try {
    payload = jwt.verify(match[1], getJwtSecret());
  } catch {
    throw new AppError(401, 'UNAUTHORIZED', 'Geçersiz veya süresi dolmuş oturum');
  }

  const userId = Number(payload && payload.sub);
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new AppError(401, 'UNAUTHORIZED', 'Geçersiz oturum bilgisi');
  }

  const { rows } = await pool.query(
    `SELECT id, email, full_name, role, is_active, created_at, password_changed_at
     FROM users
     WHERE id = $1`,
    [userId],
  );

  const user = rows[0];
  if (!user || !user.is_active) {
    throw new AppError(401, 'UNAUTHORIZED', 'Oturum geçersiz veya hesap pasifleştirilmiş');
  }

  // Şifre değiştiyse (ör. "şifremi unuttum" ile) daha önce açılmış oturumlar kapanır.
  // JWT iat saniye hassasiyetindedir; aynı saniyede verilen token geçerli sayılır.
  if (user.password_changed_at && Number(payload.iat)
    < Math.floor(new Date(user.password_changed_at).getTime() / 1000)) {
    throw new AppError(401, 'UNAUTHORIZED', 'Şifreniz değiştirildi, lütfen tekrar giriş yapın');
  }

  req.user = formatUser(user);
  return next();
}

function requireRole(...roles) {
  const allowed = roles.flat();
  return function roleMiddleware(req, res, next) {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Oturum açmanız gerekiyor');
    }
    if (!allowed.includes(req.user.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Bu işlem için yetkiniz yok');
    }
    return next();
  };
}

function resolveResourceTarget(req, explicitType) {
  const fullPath = `${req.baseUrl || ''}${req.path || ''}`;
  let type = explicitType;
  if (!type) {
    if (req.params && req.params.assignmentId !== undefined) {
      type = 'assignment';
    } else if (req.params && req.params.courseId !== undefined) {
      type = 'course';
    } else if (/(?:^|\/)assignments\/[^/]+/.test(fullPath)) {
      type = 'assignment';
    } else {
      type = 'course';
    }
  }

  const rawId = type === 'assignment'
    ? (req.params?.assignmentId ?? req.params?.id)
    : (req.params?.courseId ?? req.params?.id);

  const strId = String(rawId ?? '');
  if (!/^[1-9]\d*$/.test(strId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Geçersiz kimlik parametresi', [
      { path: 'id', message: 'Kimlik pozitif tam sayı olmalı' },
    ]);
  }

  return { type, id: Number(strId) };
}

async function handleRequireCourseInstructor(explicitType, req, res, next) {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Oturum açmanız gerekiyor');
  }

  const { type, id } = resolveResourceTarget(req, explicitType);

  if (type === 'assignment') {
    const { rows } = await pool.query(
      `SELECT a.*, c.instructor_id
       FROM assignments a
       JOIN courses c ON c.id = a.course_id
       WHERE a.id = $1`,
      [id],
    );
    const assignment = rows[0];
    if (!assignment) {
      throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');
    }
    if (req.user.role !== 'instructor' || assignment.instructor_id !== req.user.id) {
      throw new AppError(403, 'FORBIDDEN', 'Bu ödevin eğitmeni değilsiniz');
    }
    req.assignment = assignment;
    return next();
  }

  const { rows } = await pool.query('SELECT * FROM courses WHERE id = $1', [id]);
  const course = rows[0];
  if (!course) {
    throw new AppError(404, 'NOT_FOUND', 'Ders bulunamadı');
  }
  if (req.user.role !== 'instructor' || course.instructor_id !== req.user.id) {
    throw new AppError(403, 'FORBIDDEN', 'Bu dersin eğitmeni değilsiniz');
  }
  req.course = course;
  return next();
}

function requireCourseInstructor(reqOrType, res, next) {
  if (typeof next === 'function') {
    return handleRequireCourseInstructor(null, reqOrType, res, next);
  }
  const explicitType = typeof reqOrType === 'string' ? reqOrType : null;
  return (req, res2, next2) => handleRequireCourseInstructor(explicitType, req, res2, next2);
}

async function handleRequireEnrollment(explicitType, req, res, next) {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Oturum açmanız gerekiyor');
  }

  const { type, id } = resolveResourceTarget(req, explicitType);

  if (type === 'assignment') {
    const { rows } = await pool.query('SELECT * FROM assignments WHERE id = $1', [id]);
    const assignment = rows[0];
    if (!assignment) {
      throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');
    }
    if (req.user.role !== 'student') {
      throw new AppError(403, 'FORBIDDEN', 'Bu işlem yalnızca derse kayıtlı öğrenciler içindir');
    }
    const { rowCount } = await pool.query(
      'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
      [assignment.course_id, req.user.id],
    );
    if (rowCount === 0) {
      throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');
    }
    if (assignment.is_published === false) {
      throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');
    }
    // Seçili öğrencilere atanmış ödevi diğer öğrenciler göremez (taslak gibi 404)
    const { rows: [assigned] } = await pool.query('SELECT is_assigned_to($1, $2) AS ok', [assignment.id, req.user.id]);
    if (!assigned.ok) {
      throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');
    }
    req.assignment = assignment;
    return next();
  }

  const { rows } = await pool.query('SELECT * FROM courses WHERE id = $1', [id]);
  const course = rows[0];
  if (!course) {
    throw new AppError(404, 'NOT_FOUND', 'Ders bulunamadı');
  }
  if (req.user.role !== 'student') {
    throw new AppError(403, 'FORBIDDEN', 'Bu işlem yalnızca derse kayıtlı öğrenciler içindir');
  }
  const { rowCount } = await pool.query(
    'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
    [course.id, req.user.id],
  );
  if (rowCount === 0) {
    throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');
  }
  req.course = course;
  return next();
}

function requireEnrollment(reqOrType, res, next) {
  if (typeof next === 'function') {
    return handleRequireEnrollment(null, reqOrType, res, next);
  }
  const explicitType = typeof reqOrType === 'string' ? reqOrType : null;
  return (req, res2, next2) => handleRequireEnrollment(explicitType, req, res2, next2);
}

authenticate.authenticate = authenticate;
requireRole.requireRole = requireRole;
requireCourseInstructor.requireCourseInstructor = requireCourseInstructor;
requireEnrollment.requireEnrollment = requireEnrollment;

module.exports = {
  authenticate,
  requireRole,
  requireCourseInstructor,
  requireEnrollment,
  formatUser,
  signToken,
};
