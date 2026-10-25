const express = require('express');
const bcrypt = require('bcrypt');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, validate, formatUser, signToken } = require('../middleware');

const router = express.Router();

const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS) || 10;

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email('Geçerli bir e-posta adresi girin'),
  password: z.string().min(8, 'Şifre en az 8 karakter olmalı'),
  fullName: z.string().trim().min(1, 'Ad soyad boş olamaz').max(100, 'Ad soyad en fazla 100 karakter olabilir'),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Geçerli bir e-posta adresi girin'),
  password: z.string().min(1, 'Şifre zorunludur'),
});

router.post('/register', validate({ body: registerSchema }), async (req, res) => {
  const { email, password, fullName } = req.body;
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  let row;
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (email, full_name, password_hash, role)
       VALUES ($1, $2, $3, 'student')
       RETURNING id, email, full_name, role, is_active, created_at`,
      [email, fullName, passwordHash],
    );
    row = rows[0];
  } catch (err) {
    if (err && err.code === '23505') {
      throw new AppError(409, 'EMAIL_TAKEN', 'Bu e-posta adresiyle kayıtlı bir hesap zaten var');
    }
    throw err;
  }

  const user = formatUser(row);
  const { token, expiresAt } = signToken(user);
  res.status(201).json({ token, expiresAt, user });
});

router.post('/login', validate({ body: loginSchema }), async (req, res) => {
  const { email, password } = req.body;

  const { rows } = await pool.query(
    `SELECT id, email, full_name, password_hash, role, is_active, created_at
     FROM users
     WHERE email = $1`,
    [email],
  );

  const row = rows[0];
  if (!row) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'E-posta veya şifre hatalı');
  }

  const isPasswordValid = await bcrypt.compare(password, row.password_hash);
  if (!isPasswordValid) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'E-posta veya şifre hatalı');
  }

  if (!row.is_active) {
    throw new AppError(403, 'ACCOUNT_DISABLED', 'Hesabınız pasifleştirilmiş');
  }

  const user = formatUser(row);
  const { token, expiresAt } = signToken(user);
  res.status(200).json({ token, expiresAt, user });
});

router.get('/me', authenticate, (req, res) => {
  res.status(200).json({ user: req.user });
});

module.exports = router;
