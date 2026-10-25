const express = require('express');
const { authenticate } = require('../middleware');

const router = express.Router();

router.get('/', authenticate, (req, res) => {
  res.status(200).json({ now: new Date().toISOString() });
});

module.exports = router;
