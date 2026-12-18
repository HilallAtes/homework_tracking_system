import { useState } from 'react';
import { Link } from 'react-router-dom';
import { GraduationCap, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getErrorMessage } from '../api/client';

export default function Login() {
  const { login } = useAuth();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      // Başarılı girişte GuestOnly bileşeni kullanıcıyı otomatik yönlendirir.
      await login(form.email.trim(), form.password);
    } catch (err) {
      setError(getErrorMessage(err, 'Giriş yapılamadı.'));
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-indigo-50 to-slate-100 p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-lg">
            <GraduationCap className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-bold text-slate-800">Ödev Takip Sistemi</h1>
          <p className="text-sm text-slate-500">Hesabınıza giriş yapın</p>
        </div>

        <form onSubmit={submit} className="card space-y-4" data-testid="login-form">
          <div>
            <label className="label" htmlFor="email">
              E-posta
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              className="input"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="ornek@ogr.edu.tr"
              data-testid="login-email"
            />
          </div>
          <div>
            <div className="flex items-center justify-between">
              <label className="label" htmlFor="password">
                Şifre
              </label>
              <Link
                to="/forgot-password"
                className="mb-1 text-xs font-medium text-indigo-600 hover:underline"
                data-testid="forgot-password-link"
              >
                Şifremi unuttum
              </Link>
            </div>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              className="input"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder="••••••••"
              data-testid="login-password"
            />
          </div>

          {error && (
            <p role="alert" data-testid="form-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          <button type="submit" disabled={loading} className="btn btn-primary w-full" data-testid="login-submit">
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            Giriş Yap
          </button>

          <p className="text-center text-sm text-slate-600">
            Hesabınız yok mu?{' '}
            <Link to="/register" className="font-medium text-indigo-600 hover:underline">
              Kayıt olun
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}
