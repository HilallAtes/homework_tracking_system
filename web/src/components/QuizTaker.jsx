import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleSlash, Loader2, PlayCircle, Send, XCircle } from 'lucide-react';
import { services, getErrorCode, getErrorMessage, toast } from '../api/client';
import CountdownTimer from './CountdownTimer';
import Spinner from './Spinner';
import { fmtDate } from '../lib/format';

/* Öğrenci quiz ekranı: deneme başlat/devam et, süre sayacı (sunucu saatine göre), otomatik kayıt,
 * gönderme onayı ve geri verilen notun soru bazında sonucu. Süre sunucuda da denetlenir:
 * süre dolunca son kaydedilen cevaplar gönderilir. */

const AUTOSAVE_MS = 1500;

const ATTEMPT_STATUS = {
  in_progress: 'Devam ediyor',
  submitted: 'Gönderildi',
  expired: 'Süresi doldu (teslim edilmedi)',
};

export function formatAnswer(q, answer) {
  if (answer == null || (Array.isArray(answer) && answer.length === 0) || answer === '') return 'Boş';
  if (q.type === 'true_false') return answer ? 'Doğru' : 'Yanlış';
  if (q.type === 'single') return q.options[answer] ?? '?';
  if (q.type === 'multiple') return answer.map((i) => q.options[i] ?? '?').join(', ');
  return answer;
}

function QuestionInput({ q, value, onChange, disabled }) {
  if (q.type === 'single' || q.type === 'multiple') {
    const multi = q.type === 'multiple';
    const selected = multi ? (value ?? []) : value;
    return (
      <div className="space-y-1">
        {multi && <p className="text-xs text-slate-500">Birden fazla doğru seçenek olabilir.</p>}
        {q.options.map((o, i) => (
          <label key={i} className="flex items-center gap-2 text-sm">
            <input
              type={multi ? 'checkbox' : 'radio'}
              name={`answer-${q.id}`}
              checked={multi ? selected.includes(i) : selected === i}
              disabled={disabled}
              onChange={() =>
                onChange(
                  multi
                    ? selected.includes(i)
                      ? selected.filter((x) => x !== i)
                      : [...selected, i].sort((a, b) => a - b)
                    : i,
                )
              }
              data-testid={`answer-${q.id}-${i}`}
            />
            {o}
          </label>
        ))}
      </div>
    );
  }
  if (q.type === 'true_false') {
    return (
      <div className="flex gap-4 text-sm">
        {[true, false].map((v) => (
          <label key={String(v)} className="flex items-center gap-2">
            <input
              type="radio"
              name={`answer-${q.id}`}
              checked={value === v}
              disabled={disabled}
              onChange={() => onChange(v)}
              data-testid={`answer-${q.id}-${v}`}
            />
            {v ? 'Doğru' : 'Yanlış'}
          </label>
        ))}
      </div>
    );
  }
  return (
    <textarea
      className="input"
      rows={3}
      maxLength={5000}
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      data-testid={`answer-${q.id}-text`}
    />
  );
}

function AttemptResults({ attempt, maxPoints }) {
  return (
    <div className="space-y-2" data-testid="quiz-results">
      <p className="text-sm">
        Not: <b data-testid="quiz-score">{attempt.grade.finalPoints}</b> / {maxPoints}
        {attempt.grade.latePenaltyApplied > 0 && ` (−${attempt.grade.latePenaltyApplied} geç teslim cezası)`}
      </p>
      <ol className="space-y-2">
        {attempt.results.map((r) => {
          const full = r.awardedPoints != null && r.awardedPoints >= r.points;
          const zero = r.awardedPoints === 0;
          return (
            <li key={r.id} className="rounded-lg border border-slate-200 p-2 text-sm">
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium">
                  {r.position}. {r.prompt}
                </p>
                <span
                  className={`badge shrink-0 ${full ? 'bg-emerald-100 text-emerald-700' : zero ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}
                >
                  {r.awardedPoints ?? '—'} / {r.points}
                </span>
              </div>
              <p className="mt-1 flex items-center gap-1 text-slate-600">
                {full ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <XCircle className="h-4 w-4 text-red-500" />
                )}
                Cevabınız: {formatAnswer(r, r.answer)}
              </p>
              {'correct' in r && r.correct != null && (
                <p className="text-xs text-emerald-700" data-testid="quiz-correct">
                  {r.type === 'short_text' ? 'Örnek cevap' : 'Doğru cevap'}: {formatAnswer(r, r.correct)}
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export default function QuizTaker({ assignment, serverOffset = 0, closed = false }) {
  const id = assignment.id;
  const [summary, setSummary] = useState(null);
  const [attempts, setAttempts] = useState([]);
  const [attempt, setAttempt] = useState(null);
  const [answers, setAnswers] = useState({});
  const [saveState, setSaveState] = useState('saved'); // saved | dirty | saving | error
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const dirtyRef = useRef({});
  const submittingRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const [{ quiz }, mine] = await Promise.all([services.getQuiz(id), services.getMyQuizAttempts(id)]);
      setSummary(quiz);
      setAttempts(mine.items);
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Değişen cevaplar kısa bir beklemeden sonra kaydedilir
  const flush = useCallback(async () => {
    const pending = dirtyRef.current;
    if (!attempt || Object.keys(pending).length === 0) return;
    dirtyRef.current = {};
    setSaveState('saving');
    try {
      await services.saveQuizAnswers(id, attempt.id, pending);
      setSaveState(Object.keys(dirtyRef.current).length ? 'dirty' : 'saved');
    } catch (e) {
      dirtyRef.current = { ...pending, ...dirtyRef.current };
      setSaveState('error');
      if (getErrorCode(e) === 'ATTEMPT_EXPIRED' || getErrorCode(e) === 'ATTEMPT_SUBMITTED') {
        toast('error', getErrorMessage(e));
        setAttempt(null);
        load();
      }
    }
  }, [attempt, id, load]);

  useEffect(() => {
    if (saveState !== 'dirty') return undefined;
    const t = setTimeout(flush, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [saveState, answers, flush]);

  const setAnswer = (qid, value) => {
    setAnswers((cur) => ({ ...cur, [qid]: value }));
    dirtyRef.current = { ...dirtyRef.current, [qid]: value };
    setSaveState('dirty');
  };

  const start = async () => {
    const limit = summary.settings.timeLimitMinutes;
    if (
      !summary.openAttemptId &&
      limit &&
      !window.confirm(`Quiz ${limit} dakika sürer ve başladıktan sonra süre durmaz. Başlansın mı?`)
    )
      return;
    setBusy(true);
    try {
      const { attempt: a } = await services.startQuizAttempt(id);
      dirtyRef.current = {};
      setAnswers(a.answers || {});
      setSaveState('saved');
      setAttempt(a);
    } catch (e) {
      toast('error', getErrorMessage(e));
      load();
    } finally {
      setBusy(false);
    }
  };

  const submit = async ({ auto = false } = {}) => {
    if (!attempt || submittingRef.current) return;
    if (!auto) {
      const empty = attempt.questions.filter((q) => {
        const v = answers[q.id];
        return v == null || v === '' || (Array.isArray(v) && v.length === 0);
      }).length;
      const msg = empty > 0 ? `${empty} soru boş. Quiz yine de gönderilsin mi?` : 'Quiz gönderilsin mi?';
      if (!window.confirm(`${msg} Gönderdikten sonra cevaplar değiştirilemez.`)) return;
    }
    submittingRef.current = true;
    setBusy(true);
    try {
      const res = await services.submitQuizAttempt(id, attempt.id, answers);
      toast(
        'success',
        res.gradeReturned ? 'Quiz gönderildi, notunuz hazır.' : 'Quiz gönderildi. Not, eğitmen geri verince görünür.',
      );
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      submittingRef.current = false;
      dirtyRef.current = {};
      setAttempt(null);
      setBusy(false);
      await load();
    }
  };

  if (loading) return <Spinner />;
  if (error || !summary) {
    return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error || 'Quiz yüklenemedi.'}</p>;
  }

  const s = summary.settings;
  const left = s.maxAttempts - summary.attemptsUsed;
  const canStart = !closed && (summary.openAttemptId || left > 0);

  if (attempt) {
    return (
      <div className="space-y-4" data-testid="quiz-attempt">
        <CountdownTimer
          deadline={attempt.expiresAt}
          serverOffset={serverOffset}
          onStatusChange={(expired) => expired && submit({ auto: true })}
        />
        <div className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{attempt.attemptNo}. deneme</h2>
            <span className="text-xs text-slate-500" data-testid="quiz-save-state">
              {saveState === 'saving'
                ? 'Kaydediliyor…'
                : saveState === 'dirty'
                  ? 'Kaydedilmemiş değişiklik var'
                  : saveState === 'error'
                    ? 'Kaydedilemedi, tekrar denenecek'
                    : 'Tüm cevaplar kaydedildi'}
            </span>
          </div>
          <ol className="space-y-4">
            {attempt.questions.map((q, i) => (
              <li key={q.id} className="space-y-2 border-b border-slate-100 pb-4" data-testid="quiz-take-question">
                <div className="flex items-start justify-between gap-2">
                  <p className="whitespace-pre-line font-medium">
                    {i + 1}. {q.prompt}
                  </p>
                  <span className="badge shrink-0 bg-slate-100 text-slate-700">{q.points} puan</span>
                </div>
                <QuestionInput q={q} value={answers[q.id]} onChange={(v) => setAnswer(q.id, v)} disabled={busy} />
              </li>
            ))}
          </ol>
          <div className="flex justify-end">
            <button className="btn btn-primary" onClick={() => submit()} disabled={busy} data-testid="quiz-submit">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Gönder
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="quiz-taker">
      <div className="card space-y-3">
        <h2 className="text-lg font-semibold">Quiz</h2>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="badge bg-slate-100 text-slate-700">{summary.questionCount} soru</span>
          <span className="badge bg-slate-100 text-slate-700">{summary.totalPoints} puan</span>
          <span className="badge bg-slate-100 text-slate-700">
            {s.timeLimitMinutes ? `Süre: ${s.timeLimitMinutes} dk` : 'Süre sınırı yok'}
          </span>
          <span className="badge bg-slate-100 text-slate-700" data-testid="quiz-attempts-left">
            Deneme hakkı: {Math.max(left, 0)} / {s.maxAttempts}
          </span>
        </div>
        {canStart ? (
          <button className="btn btn-primary" onClick={start} disabled={busy} data-testid="quiz-start">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}
            {summary.openAttemptId ? 'Kaldığın yerden devam et' : 'Quize başla'}
          </button>
        ) : (
          <p className="flex items-center gap-2 text-sm text-slate-500" data-testid="quiz-closed">
            <CircleSlash className="h-4 w-4" />
            {closed ? 'Quiz süresi doldu.' : 'Deneme hakkınız kalmadı.'}
          </p>
        )}
        {s.maxAttempts > 1 && <p className="text-xs text-slate-500">Ortalamaya son denemeniz girer.</p>}
      </div>

      <div className="card" data-testid="quiz-history">
        <h2 className="mb-3 text-lg font-semibold">Denemelerim</h2>
        {attempts.length === 0 ? (
          <p className="py-4 text-center text-sm text-slate-500">Henüz deneme yapmadınız.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {attempts.map((t) => (
              <li key={t.id} className="space-y-2 py-3" data-testid="quiz-attempt-item">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="badge bg-slate-100 text-slate-700">{t.attemptNo}. deneme</span>
                    {ATTEMPT_STATUS[t.status]}
                    {t.submittedAt && <span className="text-xs text-slate-500">{fmtDate(t.submittedAt)}</span>}
                    {t.isLate && <span className="badge bg-amber-100 text-amber-700">Geç</span>}
                  </span>
                  {t.status === 'submitted' && !t.grade && (
                    <span className="badge bg-amber-100 text-amber-700" data-testid="quiz-grade-pending">
                      Not henüz geri verilmedi
                    </span>
                  )}
                </div>
                {t.grade && t.results && <AttemptResults attempt={t} maxPoints={assignment.maxPoints} />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
