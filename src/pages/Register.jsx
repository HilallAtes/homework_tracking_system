import { useState } from 'react';
import { Link } from 'react-router-dom';
import { GraduationCap, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getErrorMessage } from '../api/client';

export default function Register() {
  const { register } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '', role: 'student' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (form.password.length < 6) return setError('Şifre en az 6 karakter olmalıdır.');
    if (form.password !== form.confirm) return setError('Şifreler eşleşmiyor.');
    setLoading(true);
    try {
      await register({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role, // admin rolü kayıt ekranından seçilemez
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
          <p className="text-sm text-slate-500">Ödev Takip Sistemi'ne katılın</p>
        </div>

        <form onSubmit={submit} className="card space-y-4">
          <div>
            <label className="label" htmlFor="name">Ad Soyad</label>
            <input id="name" required className="input" value={form.name} onChange={set('name')} />
          </div>
          <div>
            <label className="label" htmlFor="email">E-posta</label>
            <input id="email" type="email" required className="input" value={form.email} onChange={set('email')} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="password">Şifre</label>
              <input id="password" type="password" required className="input" value={form.password} onChange={set('password')} />
            </div>
            <div>
              <label className="label" htmlFor="confirm">Şifre (tekrar)</label>
              <input id="confirm" type="password" required className="input" value={form.confirm} onChange={set('confirm')} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="role">Rol</label>
            <select id="role" className="input" value={form.role} onChange={set('role')}>
              <option value="student">Öğrenci</option>
              <option value="teacher">Eğitmen</option>
            </select>
          </div>

          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

          <button type="submit" disabled={loading} className="btn btn-primary w-full">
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