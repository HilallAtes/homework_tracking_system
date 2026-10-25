// Tüm uçların fırlattığı hata. errorHandler (#11) bunu
// { error: { code, message } } biçimine ve status koduna çevirir.
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

module.exports = { AppError };

