import { getErrorCode, getErrorMessage } from '../api/client';

describe('API hata biçimi (docs/api.md)', () => {
  test('{ error: { code, message } } biçimini okur', () => {
    const err = { response: { status: 409, data: { error: { code: 'EMAIL_TAKEN', message: 'Bu e-posta kayıtlı' } } } };
    expect(getErrorCode(err)).toBe('EMAIL_TAKEN');
    expect(getErrorMessage(err)).toBe('Bu e-posta kayıtlı');
  });

  test('sunucuya ulaşılamazsa anlaşılır mesaj verir', () => {
    expect(getErrorMessage({ request: {} })).toMatch(/ulaşılamıyor/);
  });
});
