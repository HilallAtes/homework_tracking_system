const express = require('express');
const { pool } = require('./db');

const app = express();
app.use(express.json());

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', db: 'ok' });
  } catch {
    res.status(503).json({ status: 'error', db: 'unreachable' });
  }
});

// Rotalar buraya eklenir: app.use('/api/auth', require('./routes/auth'));

module.exports = app;
