import { useState } from 'react';
import { Link } from 'react-router-dom';
import { GraduationCap, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getErrorMessage } from '../api/client';

export default function Register() {
  const { register } = useAuth();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (form.password.length < 8) return setError('Şifre en az 8 karakter olmalıdır.');
    if (form.password !== form.confirm) return setError('Şifreler eşleşmiyor.');
    setLoading(true);
    try {
      await register({
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        password: form.password,
        // Kayıt yalnızca öğrenci hesabı açar; eğitmen rolünü admin atar (docs/api.md)
      });
    } catch (err) {
      setError(getErrorMessage(err, 'Kayıt tamamlanamadı.'));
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
          <h1 className="text-2xl font-bold text-slate-800">Hesap Oluştur</h1>
          <p className="text-sm text-slate-500">Öğrenci hesabınızı oluşturun</p>
        </div>

        <form onSubmit={submit} className="card space-y-4">
          <div>
            <label className="label" htmlFor="name">
              Ad Soyad
            </label>
            <input
              id="name"
              required
              maxLength={100}
              className="input"
              value={form.fullName}
              onChange={set('fullName')}
              data-testid="register-name"
            />
          </div>
          <div>
            <label className="label" htmlFor="email">
              E-posta
            </label>
            <input
              id="email"
              type="email"
              required
              className="input"
              value={form.email}
              onChange={set('email')}
              data-testid="register-email"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="password">
                Şifre
              </label>
              <input
                id="password"
                type="password"
                required
                className="input"
                value={form.password}
                onChange={set('password')}
                data-testid="register-password"
              />
            </div>
            <div>
              <label className="label" htmlFor="confirm">
                Şifre (tekrar)
              </label>
              <input
                id="confirm"
                type="password"
                required
                className="input"
                value={form.confirm}
                onChange={set('confirm')}
                data-testid="register-confirm"
              />
            </div>
          </div>
          <p className="text-xs text-slate-500">Kayıt öğrenci hesabı açar. Eğitmen hesabını yönetici tanımlar.</p>

          {error && (
            <p role="alert" data-testid="form-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          <button type="submit" disabled={loading} className="btn btn-primary w-full" data-testid="register-submit">
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            Kayıt Ol
          </button>

          <p className="text-center text-sm text-slate-600">
            Zaten hesabınız var mı?{' '}
            <Link to="/login" className="font-medium text-indigo-600 hover:underline">
              Giriş yapın
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}
