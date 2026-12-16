import { useEffect, useState } from 'react';
import { Loader2, MessageSquare, Send } from 'lucide-react';
import { services, getErrorMessage } from '../api/client';
import { fmtDate, ROLE_LABELS } from '../lib/format';

/* Bir notun geri bildirim yazışması: eğitmen yorum yazar, öğrenci cevap verir (#22). */
export default function FeedbackThread({ gradeId }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    services
      .getFeedback(gradeId)
      .then((r) => alive && setItems(r.items))
      .catch((e) => alive && setError(getErrorMessage(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [gradeId]);

  const send = async (e) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError('');
    try {
      const { feedback } = await services.addFeedback(gradeId, body.trim());
      setItems((list) => [...list, feedback]);
      setBody('');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2" data-testid="feedback-thread">
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
      ) : items.length === 0 ? (
        <p className="text-xs text-slate-500">Henüz geri bildirim yok.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((f) => (
            <li key={f.id} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                <MessageSquare className="h-3.5 w-3.5" />
                <span className="font-medium text-slate-700">{f.author.fullName}</span>
                <span>{ROLE_LABELS[f.author.role]}</span>
                <span>{fmtDate(f.createdAt)}</span>
              </p>
              <p className="mt-1 whitespace-pre-line text-slate-700">{f.body}</p>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={send} className="flex gap-2">
        <input
          className="input"
          maxLength={2000}
          placeholder="Yorum yazın..."
          value={body}
          onChange={(e) => setBody(e.target.value)}
          data-testid="feedback-input"
        />
        <button
          className="btn btn-secondary shrink-0"
          disabled={busy || !body.trim()}
          aria-label="Gönder"
          data-testid="feedback-send"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
