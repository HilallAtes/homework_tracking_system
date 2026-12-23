import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2, X } from 'lucide-react';
import { services, getErrorDetails, getErrorMessage, toast } from '../api/client';
import Spinner from './Spinner';

/* Quiz düzenleyici — eğitmen (docs/api.md "Quiz (test)").
 * Soru türleri: tek seçim, çoklu seçim, doğru/yanlış, açık uçlu. Soru puanları toplamı ödevin
 * azami puanına eşit olmalı (yayında sunucu denetler). Deneme başladıktan sonra sorular kilitlenir. */

export const QUESTION_TYPES = [
  { value: 'single', label: 'Tek seçim' },
  { value: 'multiple', label: 'Çoklu seçim' },
  { value: 'true_false', label: 'Doğru / Yanlış' },
  { value: 'short_text', label: 'Açık uçlu (elle puanlanır)' },
];

const toCents = (v) => Math.round(Number(v) * 100);

export const emptyQuestion = (type = 'single') => ({
  type,
  prompt: '',
  options: type === 'single' || type === 'multiple' ? ['', ''] : [],
  correct: type === 'multiple' ? [] : type === 'true_false' ? true : type === 'short_text' ? '' : 0,
  points: '10',
});

const fromQuiz = (questions) =>
  questions.map((q) => ({
    type: q.type,
    prompt: q.prompt,
    options: [...q.options],
    correct: q.type === 'short_text' ? (q.correct ?? '') : q.correct,
    points: String(q.points),
  }));

// Form durumu → PUT gövdesindeki questions dizisi
export function toQuizPayload(rows) {
  return rows.map((q) => {
    const choice = q.type === 'single' || q.type === 'multiple';
    return {
      type: q.type,
      prompt: q.prompt.trim(),
      options: choice ? q.options.map((o) => o.trim()) : [],
      correct: q.type === 'short_text' ? q.correct.trim() || null : q.correct,
      points: Number(q.points),
    };
  });
}

// İstemci tarafı ön denetim; ilk hata metnini döner (son karar sunucuda)
export function quizEditorIssue(rows) {
  for (const [i, q] of rows.entries()) {
    const n = i + 1;
    if (!q.prompt.trim()) return `${n}. sorunun metni boş olamaz.`;
    if (!(Number(q.points) > 0)) return `${n}. sorunun puanı 0'dan büyük olmalı.`;
    if (q.type === 'single' || q.type === 'multiple') {
      if (q.options.length < 2) return `${n}. soruda en az 2 seçenek olmalı.`;
      if (q.options.some((o) => !o.trim())) return `${n}. soruda boş seçenek var.`;
      if (q.type === 'multiple' && q.correct.length === 0) return `${n}. soruda en az bir doğru seçenek işaretleyin.`;
    }
  }
  return null;
}

function OptionsEditor({ q, index, disabled, update }) {
  const setOption = (j, value) => update({ options: q.options.map((o, k) => (k === j ? value : o)) });
  const removeOption = (j) => {
    const options = q.options.filter((_, k) => k !== j);
    // Doğru cevap sıraları kaydırılır
    const shift = (c) => (c > j ? c - 1 : c);
    const correct =
      q.type === 'single' ? (q.correct === j ? 0 : shift(q.correct)) : q.correct.filter((c) => c !== j).map(shift);
    update({ options, correct });
  };
  const toggleCorrect = (j) => {
    if (q.type === 'single') update({ correct: j });
    else
      update({
        correct: q.correct.includes(j) ? q.correct.filter((c) => c !== j) : [...q.correct, j].sort((a, b) => a - b),
      });
  };
  return (
    <div className="space-y-1">
      <span className="label">Seçenekler (doğru olanları işaretleyin)</span>
      {q.options.map((o, j) => (
        <div key={j} className="flex items-center gap-2">
          <input
            type={q.type === 'single' ? 'radio' : 'checkbox'}
            name={`q${index}-correct`}
            checked={q.type === 'single' ? q.correct === j : q.correct.includes(j)}
            onChange={() => toggleCorrect(j)}
            disabled={disabled}
            aria-label={`${j + 1}. seçenek doğru`}
            data-testid={`q${index}-correct-${j}`}
          />
          <input
            className="input"
            value={o}
            maxLength={500}
            onChange={(e) => setOption(j, e.target.value)}
            disabled={disabled}
            placeholder={`${j + 1}. seçenek`}
            data-testid={`q${index}-option-${j}`}
          />
          {!disabled && q.options.length > 2 && (
            <button type="button" className="text-slate-400 hover:text-red-600" onClick={() => removeOption(j)}>
              <X className="h-4 w-4" aria-label="Seçeneği sil" />
            </button>
          )}
        </div>
      ))}
      {!disabled && q.options.length < 10 && (
        <button
          type="button"
          className="text-xs font-medium text-indigo-600 hover:underline"
          onClick={() => update({ options: [...q.options, ''] })}
          data-testid={`q${index}-add-option`}
        >
          + Seçenek ekle
        </button>
      )}
    </div>
  );
}

export default function QuizEditor({ assignment, onClose }) {
  const [rows, setRows] = useState([]);
  const [settings, setSettings] = useState(null);
  const [locked, setLocked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    services
      .getQuiz(assignment.id)
      .then(({ quiz }) => {
        if (!alive) return;
        setRows(fromQuiz(quiz.questions));
        setSettings(quiz.settings);
        setLocked(quiz.locked);
      })
      .catch((e) => alive && setError(getErrorMessage(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [assignment.id]);

  if (loading) return <Spinner />;

  const total = rows.reduce((s, q) => s + toCents(q.points || 0), 0) / 100;
  const matches = toCents(total) === toCents(assignment.maxPoints);
  const update = (i, patch) => setRows((cur) => cur.map((q, k) => (k === i ? { ...q, ...patch } : q)));
  const move = (i, d) =>
    setRows((cur) => {
      const next = [...cur];
      [next[i], next[i + d]] = [next[i + d], next[i]];
      return next;
    });
  const setS = (key, value) => setSettings((s) => ({ ...s, [key]: value }));

  const save = async () => {
    setError('');
    const issue = locked ? null : quizEditorIssue(rows);
    if (issue) return setError(issue);
    setBusy(true);
    try {
      const body = { settings: { ...settings, timeLimitMinutes: settings.timeLimitMinutes || null } };
      if (!locked) body.questions = toQuizPayload(rows);
      const { quiz } = await services.saveQuiz(assignment.id, body);
      setRows(fromQuiz(quiz.questions));
      setSettings(quiz.settings);
      setLocked(quiz.locked);
      toast('success', 'Quiz kaydedildi.');
    } catch (e) {
      const d = getErrorDetails(e)[0];
      setError(d ? `${getErrorMessage(e)}: ${d.message}` : getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4" data-testid="quiz-editor">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">Quiz soruları — {assignment.title}</h3>
          <p className="text-xs text-slate-500" data-testid="quiz-total">
            Toplam {total} / {assignment.maxPoints} puan
            {!matches && ' — yayınlamak için toplam azami puana eşit olmalı'}
          </p>
        </div>
        <button type="button" className="text-slate-400 hover:text-slate-700" onClick={onClose} aria-label="Kapat">
          <X className="h-5 w-5" />
        </button>
      </div>

      {settings && (
        <div className="grid gap-3 rounded-lg bg-white p-3 text-sm sm:grid-cols-2" data-testid="quiz-settings">
          <label className="flex flex-col gap-1">
            <span className="label">Süre sınırı (dakika, boş: sınırsız)</span>
            <input
              type="number"
              min="1"
              max="600"
              className="input"
              value={settings.timeLimitMinutes ?? ''}
              onChange={(e) => setS('timeLimitMinutes', e.target.value === '' ? null : Number(e.target.value))}
              data-testid="quiz-time-limit"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">Deneme hakkı</span>
            <input
              type="number"
              min="1"
              max="10"
              className="input"
              value={settings.maxAttempts}
              onChange={(e) => setS('maxAttempts', Number(e.target.value))}
              data-testid="quiz-max-attempts"
            />
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={settings.shuffleQuestions}
              onChange={(e) => setS('shuffleQuestions', e.target.checked)}
            />
            Soruları karıştır
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={settings.showCorrectAnswers}
              onChange={(e) => setS('showCorrectAnswers', e.target.checked)}
            />
            Not geri verilince doğru cevapları göster
          </label>
          <label className="flex items-center gap-2 sm:col-span-2">
            <input
              type="checkbox"
              checked={settings.autoReturn}
              onChange={(e) => setS('autoReturn', e.target.checked)}
              data-testid="quiz-auto-return"
            />
            Otomatik geri ver (yalnızca açık uçlu soru yoksa; varsa not siz geri verene kadar taslak kalır)
          </label>
        </div>
      )}

      {locked && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700" data-testid="quiz-locked">
          Öğrenciler denemeye başladı; sorular artık değiştirilemez. Ayarları değiştirebilirsiniz.
        </p>
      )}

      <ol className="space-y-3">
        {rows.map((q, i) => (
          <li key={i} className="space-y-2 rounded-lg border border-slate-200 bg-white p-3" data-testid="quiz-question">
            <div className="flex flex-wrap items-center gap-2">
              <span className="badge bg-indigo-100 text-indigo-700">{i + 1}. soru</span>
              <select
                className="input !w-auto"
                value={q.type}
                disabled={locked}
                onChange={(e) => update(i, { ...emptyQuestion(e.target.value), prompt: q.prompt, points: q.points })}
                aria-label="Soru türü"
                data-testid={`q${i}-type`}
              >
                {QUESTION_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-sm">
                Puan
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  className="input !w-24"
                  value={q.points}
                  disabled={locked}
                  onChange={(e) => update(i, { points: e.target.value })}
                  data-testid={`q${i}-points`}
                />
              </label>
              {!locked && (
                <div className="ml-auto flex items-center gap-1">
                  <button
                    type="button"
                    className="btn btn-secondary !px-2 !py-1"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                    aria-label="Yukarı taşı"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary !px-2 !py-1"
                    disabled={i === rows.length - 1}
                    onClick={() => move(i, 1)}
                    aria-label="Aşağı taşı"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary !px-2 !py-1 text-red-600"
                    onClick={() => setRows((cur) => cur.filter((_, k) => k !== i))}
                    aria-label="Soruyu sil"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
            <textarea
              className="input"
              rows={2}
              maxLength={2000}
              placeholder="Soru metni"
              value={q.prompt}
              disabled={locked}
              onChange={(e) => update(i, { prompt: e.target.value })}
              data-testid={`q${i}-prompt`}
            />
            {(q.type === 'single' || q.type === 'multiple') && (
              <OptionsEditor q={q} index={i} disabled={locked} update={(patch) => update(i, patch)} />
            )}
            {q.type === 'true_false' && (
              <div className="flex gap-4 text-sm">
                <span className="label !mb-0">Doğru cevap:</span>
                {[true, false].map((v) => (
                  <label key={String(v)} className="flex items-center gap-1">
                    <input
                      type="radio"
                      name={`q${i}-tf`}
                      checked={q.correct === v}
                      disabled={locked}
                      onChange={() => update(i, { correct: v })}
                    />
                    {v ? 'Doğru' : 'Yanlış'}
                  </label>
                ))}
              </div>
            )}
            {q.type === 'short_text' && (
              <input
                className="input"
                maxLength={2000}
                placeholder="Örnek cevap (isteğe bağlı; puanlarken size gösterilir)"
                value={q.correct}
                disabled={locked}
                onChange={(e) => update(i, { correct: e.target.value })}
              />
            )}
          </li>
        ))}
      </ol>

      {!locked && rows.length < 100 && (
        <div className="flex flex-wrap gap-2">
          {QUESTION_TYPES.map((t) => (
            <button
              key={t.value}
              type="button"
              className="btn btn-secondary !py-1 text-xs"
              onClick={() => setRows((cur) => [...cur, emptyQuestion(t.value)])}
              data-testid={`add-${t.value}`}
            >
              <Plus className="h-3.5 w-3.5" /> {t.label}
            </button>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Kapat
        </button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy} data-testid="quiz-save">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Kaydet
        </button>
      </div>
    </div>
  );
}
