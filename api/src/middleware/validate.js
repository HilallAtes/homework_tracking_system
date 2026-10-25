const { AppError } = require('../errors');

function validate(schemas = {}) {
  return function validateMiddleware(req, res, next) {
    const details = [];

    for (const key of ['params', 'query', 'body']) {
      const schema = schemas[key];
      if (!schema) continue;

      const result = schema.safeParse(req[key] ?? {});
      if (!result.success) {
        for (const issue of result.error.issues) {
          details.push({
            path: issue.path.length > 0 ? issue.path.join('.') : key,
            message: issue.message,
          });
        }
      } else if (key === 'query') {
        Object.defineProperty(req, 'query', {
          value: result.data,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      } else {
        req[key] = result.data;
      }
    }

    if (details.length > 0) {
      return next(new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', details));
    }

    return next();
  };
}

validate.validate = validate;
module.exports = validate;
