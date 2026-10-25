import { useState } from 'react';
import { Link } from 'react-router-dom';
import { GraduationCap, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getErrorMessage } from '../api/client';
import { DEMO_ACCOUNTS } from '../api/mockData';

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

        <form onSubmit={submit} className="card space-y-4">
          <div>
            <label className="label" htmlFor="email">E-posta</label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              className="input"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="ornek@okul.edu"
            />
          </div>
          <div>
            <label className="label" htmlFor="password">Şifre</label>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              className="input"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder="••••••••"
            />
          </div>

          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

          <button type="submit" disabled={loading} className="btn btn-primary w-full">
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

        <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white/70 p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Demo hesapları (tıklayıp doldurun)</p>
          <div className="flex flex-wrap gap-2">
            {DEMO_ACCOUNTS.map((a) => (
              <button
                key={a.email}
                type="button"
                className="btn btn-secondary !px-3 !py-1 text-xs"
                onClick={() => setForm({ email: a.email, password: a.password })}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}