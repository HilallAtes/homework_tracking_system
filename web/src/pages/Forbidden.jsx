import { Link } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { homeFor, useAuth } from '../context/AuthContext';

// Rolün erişemediği bir rotaya adres çubuğundan gidilince gösterilir (docs/is-bolumu.pdf §1.4).
export default function Forbidden() {
  const { user } = useAuth();
  return (
    <div className="mx-auto max-w-md py-16 text-center" data-testid="forbidden">
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600">
        <ShieldAlert className="h-8 w-8" />
      </div>
      <p className="text-sm font-semibold text-red-600">403</p>
      <h1 className="mt-1 text-2xl font-bold text-slate-800">Bu sayfaya erişim yetkiniz yok</h1>
      <p className="mt-2 text-sm text-slate-500">Bu sayfa başka bir role ait. Kendi ana sayfanıza dönebilirsiniz.</p>
      <Link to={homeFor(user?.role)} className="btn btn-primary mt-6 inline-flex">
        Ana sayfaya dön
      </Link>
    </div>
  );
}
