const { AppError } = require('../errors');

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof AppError || (err && typeof err.status === 'number' && typeof err.code === 'string')) {
    const payload = {
      error: {
        code: err.code,
        message: err.message,
      },
    };
    if (err.details !== undefined) {
      payload.error.details = err.details;
    }
    return res.status(err.status).json(payload);
  }

  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Geçersiz JSON gövdesi',
      },
    });
  }

  if (process.env.NODE_ENV !== 'test') {
    console.error(err);
  }

  return res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Sunucu hatası oluştu',
    },
  });
}

errorHandler.errorHandler = errorHandler;
module.exports = errorHandler;
