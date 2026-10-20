// Tüm uçların fırlattığı hata. errorHandler (#11) bunu
// { error: { code, message } } biçimine ve status koduna çevirir.
class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

module.exports = { AppError };
