import { useEffect, useState } from 'react';
import { Loader2, Lock, Send } from 'lucide-react';
import { services, getErrorMessage } from '../api/client';
import { fmtDate, ROLE_LABELS } from '../lib/format';

/* Ödeve özel yorumlar: öğrenci ile eğitmen arasında özel yazışma (teslim/not gerekmez).
 * Öğrenci kendi konuşmasını görür (studentId verilmez); eğitmen studentId ile öğrencinin konuşmasını açar. */
export default function PrivateComments({ assignmentId, studentId, onSent }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    services
      .getPrivateComments(assignmentId, studentId)
      .then((r) => alive && setItems(r.items))
      .catch((e) => alive && setError(getErrorMessage(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [assignmentId, studentId]);

  const send = async (e) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError('');
    try {
      const { comment } = await services.addPrivateComment(assignmentId, body.trim(), studentId);
      setItems((list) => [...list, comment]);
      setBody('');
      onSent?.(comment);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2" data-testid="private-comments">
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
      ) : items.length === 0 ? (
        <p className="text-xs text-slate-500">Henüz özel yorum yok.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((c) => (
            <li key={c.id} className="rounded-lg bg-slate-50 px-3 py-2 text-sm" data-testid="private-comment">
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                <span className="font-medium text-slate-700">{c.author.fullName}</span>
                <span>{ROLE_LABELS[c.author.role]}</span>
                <span>{fmtDate(c.createdAt)}</span>
              </p>
              <p className="mt-1 whitespace-pre-line break-words text-slate-700">{c.body}</p>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={send} className="flex gap-2">
        <input
          className="input"
          maxLength={2000}
          placeholder={studentId ? 'Öğrenciye özel yorum yazın...' : 'Eğitmeninize özel yorum yazın...'}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          data-testid="private-comment-input"
        />
        <button
          className="btn btn-secondary shrink-0"
          disabled={busy || !body.trim()}
          aria-label="Gönder"
          data-testid="private-comment-send"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}

/* Öğrencinin ödev sayfasındaki özel yorum kartı */
export function PrivateCommentsCard({ assignmentId }) {
  return (
    <div className="card" data-testid="private-comments-card">
      <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold">
        <Lock className="h-4 w-4 text-slate-400" /> Özel yorumlar
      </h2>
      <p className="mb-3 text-xs text-slate-500">Yalnızca siz ve eğitmeniniz görebilirsiniz.</p>
      <PrivateComments assignmentId={assignmentId} />
    </div>
  );
}
