import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ForgotPassword from '../pages/ForgotPassword';
import ResetPassword from '../pages/ResetPassword';
import { AuthProvider } from '../context/AuthContext';
import { services } from '../api/client';

vi.mock('../api/client', async (orig) => {
  const mod = await orig();
  return {
    ...mod,
    services: {
      ...mod.services,
      forgotPassword: vi.fn(),
      resetPassword: vi.fn(),
      me: vi.fn(() => new Promise(() => {})),
    },
  };
});

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/login" element={<p>giriş sayfası</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

test('şifremi unuttum formu isteği gönderir ve onay gösterir', async () => {
  services.forgotPassword.mockResolvedValue({ message: 'ok' });
  renderAt('/forgot-password');
  fireEvent.change(screen.getByTestId('forgot-email'), { target: { value: ' ali@ogr.edu.tr ' } });
  fireEvent.click(screen.getByTestId('forgot-submit'));
  expect(await screen.findByTestId('forgot-sent')).toHaveTextContent('ali@ogr.edu.tr');
  expect(services.forgotPassword).toHaveBeenCalledWith('ali@ogr.edu.tr');
});

test('bağlantıda token yoksa yeni bağlantı istenir', () => {
  renderAt('/reset-password');
  expect(screen.getByTestId('reset-missing-token')).toBeInTheDocument();
});

test('şifreler eşleşmezse istek gönderilmez', async () => {
  renderAt('/reset-password?token=abc');
  fireEvent.change(screen.getByTestId('reset-password'), { target: { value: 'yeniSifre1' } });
  fireEvent.change(screen.getByTestId('reset-confirm'), { target: { value: 'baskaSifre' } });
  fireEvent.click(screen.getByTestId('reset-submit'));
  expect(await screen.findByTestId('form-error')).toHaveTextContent('Şifreler eşleşmiyor');
  expect(services.resetPassword).not.toHaveBeenCalled();
});

test('geçerli token ile şifre güncellenir', async () => {
  services.resetPassword.mockResolvedValue({ message: 'ok' });
  renderAt('/reset-password?token=abc');
  fireEvent.change(screen.getByTestId('reset-password'), { target: { value: 'yeniSifre1' } });
  fireEvent.change(screen.getByTestId('reset-confirm'), { target: { value: 'yeniSifre1' } });
  fireEvent.click(screen.getByTestId('reset-submit'));
  await waitFor(() => expect(screen.getByTestId('reset-done')).toBeInTheDocument());
  expect(services.resetPassword).toHaveBeenCalledWith('abc', 'yeniSifre1');
});

test('süresi dolmuş token için sunucu hatası ve yeni bağlantı linki gösterilir', async () => {
  services.resetPassword.mockRejectedValue({
    response: {
      status: 400,
      data: {
        error: { code: 'INVALID_RESET_TOKEN', message: 'Şifre sıfırlama bağlantısı geçersiz veya süresi dolmuş.' },
      },
    },
  });
  renderAt('/reset-password?token=eski');
  fireEvent.change(screen.getByTestId('reset-password'), { target: { value: 'yeniSifre1' } });
  fireEvent.change(screen.getByTestId('reset-confirm'), { target: { value: 'yeniSifre1' } });
  fireEvent.click(screen.getByTestId('reset-submit'));
  const alert = await screen.findByTestId('form-error');
  expect(alert).toHaveTextContent('süresi dolmuş');
  expect(screen.getByRole('link', { name: 'Yeni bağlantı iste' })).toBeInTheDocument();
});
