import { useState } from 'react';
import { Link } from 'react-router-dom';
import { KeyRound, Loader2, MailCheck } from 'lucide-react';
import { getErrorMessage, services } from '../api/client';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await services.forgotPassword(email.trim());
      setSentTo(email.trim());
    } catch (err) {
      setError(getErrorMessage(err, 'İstek gönderilemedi.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-indigo-50 to-slate-100 p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-lg">
            <KeyRound className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-bold text-slate-800">Şifremi unuttum</h1>
          <p className="text-sm text-slate-500">
            Hesabınızın e-posta adresini girin, size sıfırlama bağlantısı gönderelim.
          </p>
        </div>

        {sentTo ? (
          <div className="card space-y-4 text-center" data-testid="forgot-sent">
            <MailCheck className="mx-auto h-10 w-10 text-emerald-600" />
            <p className="text-sm text-slate-700">
              <b>{sentTo}</b> adresiyle kayıtlı bir hesap varsa şifre sıfırlama bağlantısı gönderildi. Bağlantı 30
              dakika geçerlidir.
            </p>
            <p className="text-xs text-slate-500">
              E-posta birkaç dakika içinde gelmezse gereksiz (spam) klasörüne bakın.
            </p>
            <Link to="/login" className="btn btn-primary w-full">
              Girişe dön
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="card space-y-4" data-testid="forgot-form">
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
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ornek@ogr.edu.tr"
                data-testid="forgot-email"
              />
            </div>

            {error && (
              <p role="alert" data-testid="form-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}

            <button type="submit" disabled={loading} className="btn btn-primary w-full" data-testid="forgot-submit">
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              Sıfırlama bağlantısı gönder
            </button>

            <p className="text-center text-sm text-slate-600">
              Şifrenizi hatırladınız mı?{' '}
              <Link to="/login" className="font-medium text-indigo-600 hover:underline">
                Giriş yapın
              </Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
