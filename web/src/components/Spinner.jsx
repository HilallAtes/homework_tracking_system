import { Loader2 } from 'lucide-react';

export default function Spinner({ small = false }) {
  return (
    <div className={`flex justify-center ${small ? 'py-6' : 'py-20'}`} role="status" aria-label="Yükleniyor">
      <Loader2 className={`${small ? 'h-6 w-6' : 'h-8 w-8'} animate-spin text-indigo-600`} />
    </div>
  );
}
