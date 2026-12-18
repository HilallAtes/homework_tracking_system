import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, KeyRound, Loader2 } from 'lucide-react';
import { getErrorMessage, services } from '../api/client';
import { useAuth } from '../context/AuthContext';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { isAuthenticated, logout } = useAuth();
  // Token yalnızca ilk açılışta adresten okunur, sonra adres çubuğundan silinir
  // (geçmişte, ekran görüntülerinde ya da Referer başlığında kalmasın).
  const [token] = useState(() => params.get('token') || '');
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (params.has('token')) navigate('/reset-password', { replace: true });
  }, [params, navigate]);

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (form.password.length < 8) return setError('Şifre en az 8 karakter olmalıdır.');
    if (form.password !== form.confirm) return setError('Şifreler eşleşmiyor.');
    setLoading(true);
    try {
      await services.resetPassword(token, form.password);
      // Sunucu, şifre değişmeden önce açılmış oturumları geçersiz sayar
      if (isAuthenticated) logout();
      setDone(true);
    } catch (err) {
      setError(getErrorMessage(err, 'Şifre güncellenemedi.'));
    } finally {
      setLoading(false);
    }
  };

  let body;
  if (!token) {
    body = (
      <div className="card space-y-4 text-center" data-testid="reset-missing-token">
        <p className="text-sm text-slate-700">
          Bu bağlantı eksik ya da hatalı. Lütfen yeni bir sıfırlama bağlantısı isteyin.
        </p>
        <Link to="/forgot-password" className="btn btn-primary w-full">
          Yeni bağlantı iste
        </Link>
      </div>
    );
  } else if (done) {
    body = (
      <div className="card space-y-4 text-center" data-testid="reset-done">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
        <p className="text-sm text-slate-700">Şifreniz güncellendi. Yeni şifrenizle giriş yapabilirsiniz.</p>
        <Link to="/login" className="btn btn-primary w-full" data-testid="reset-go-login">
          Giriş yap
        </Link>
      </div>
    );
  } else {
    body = (
      <form onSubmit={submit} className="card space-y-4" data-testid="reset-form">
        <div>
          <label className="label" htmlFor="password">
            Yeni şifre
          </label>
          <input
            id="password"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            className="input"
            value={form.password}
            onChange={set('password')}
            placeholder="En az 8 karakter"
            data-testid="reset-password"
          />
        </div>
        <div>
          <label className="label" htmlFor="confirm">
            Yeni şifre (tekrar)
          </label>
          <input
            id="confirm"
            type="password"
            required
            autoComplete="new-password"
            className="input"
            value={form.confirm}
            onChange={set('confirm')}
            data-testid="reset-confirm"
          />
        </div>

        {error && (
          <div role="alert" data-testid="form-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}{' '}
            {/geçersiz|süresi/i.test(error) && (
              <Link to="/forgot-password" className="font-medium underline">
                Yeni bağlantı iste
              </Link>
            )}
          </div>
        )}

        <button type="submit" disabled={loading} className="btn btn-primary w-full" data-testid="reset-submit">
          {loading && <Loader2 className="h-4 w-4 animate-spin" />}
          Şifremi güncelle
        </button>
      </form>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-indigo-50 to-slate-100 p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-lg">
            <KeyRound className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-bold text-slate-800">Yeni şifre belirle</h1>
        </div>
        {body}
      </div>
    </div>
  );
}
