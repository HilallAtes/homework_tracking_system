import { useState } from 'react';
import { ChevronDown, ChevronUp, ScanSearch } from 'lucide-react';
import { services, getErrorMessage } from '../api/client';

const LEVELS = {
  high: { label: 'Yüksek', cls: 'bg-red-100 text-red-700' },
  medium: { label: 'Orta', cls: 'bg-amber-100 text-amber-700' },
  low: { label: 'Düşük', cls: 'bg-slate-100 text-slate-600' },
};

const THRESHOLDS = [0.1, 0.2, 0.3, 0.5];

export const pct = (v) => `%${Math.round(v * 100)}`;

/* Benzerlik (intihal) kontrolü (GET /api/assignments/:id/similarity).
 * Dosyalar sunucuda okunduğu için istek eğitmen düğmeye basınca atılır. */
// Grup ödevinde karşılaştırılan birim gruptur: "Grup adı (yükleyen)"
const who = (x) => (x.group ? `${x.group.name} (${x.student.fullName})` : x.student.fullName);

export default function SimilarityPanel({ assignmentId }) {
  const [threshold, setThreshold] = useState(0.2);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);

  const run = async () => {
    setLoading(true);
    setError('');
    try {
      setResult(await services.getAssignmentSimilarity(assignmentId, threshold));
      setOpen(null);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="card space-y-3" data-testid="similarity-panel">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold">Benzerlik kontrolü</h2>
          <p className="text-xs text-slate-500">
            Öğrencilerin son teslimleri birbiriyle karşılaştırılır (pdf, docx, pptx, zip içindeki kod ve metin
            dosyaları). Sonuç yalnızca bir uyarıdır; kararı siz verirsiniz.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="input !w-auto"
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
            aria-label="Benzerlik eşiği"
            data-testid="similarity-threshold"
          >
            {THRESHOLDS.map((t) => (
              <option key={t} value={t}>
                Eşik {pct(t)}
              </option>
            ))}
          </select>
          <button className="btn btn-primary" onClick={run} disabled={loading} data-testid="similarity-run">
            <ScanSearch className="h-4 w-4" /> {loading ? 'Kontrol ediliyor…' : 'Kontrol et'}
          </button>
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {result && (
        <div className="space-y-3" data-testid="similarity-result">
          <p className="text-sm text-slate-600">
            {result.submissionCount} teslimden {result.analyzedCount} tanesinin metni karşılaştırıldı.{' '}
            {result.pairs.length === 0
              ? `Eşiğin (${pct(result.threshold)}) üzerinde benzerlik bulunmadı.`
              : `${result.pairs.length} benzer çift bulundu.`}
          </p>

          {result.pairs.length > 0 && (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {result.pairs.map((p, i) => {
                const level = LEVELS[p.level] || LEVELS.low;
                const [a, b] = p.students;
                return (
                  <li key={`${a.submissionId}-${b.submissionId}`} className="p-3 text-sm" data-testid="similarity-pair">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {who(a)} ↔ {who(b)}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {a.fileName} • {b.fileName}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {p.exactCopy && <span className="badge bg-red-600 text-white">Birebir aynı dosya</span>}
                        <span className={`badge ${level.cls}`}>{level.label}</span>
                        <span className="w-14 text-right font-semibold" title="Jaccard benzerliği">
                          {pct(p.similarity)}
                        </span>
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Kısa metnin {pct(p.containment)} kadarı diğerinde de geçiyor.
                    </p>
                    {p.sharedPhrases.length > 0 && (
                      <div className="mt-1">
                        <button
                          type="button"
                          className="flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-indigo-600"
                          onClick={() => setOpen(open === i ? null : i)}
                        >
                          {open === i ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                          Ortak bölümler
                        </button>
                        {open === i && (
                          <ul className="mt-1 space-y-1" data-testid="similarity-phrases">
                            {p.sharedPhrases.map((s) => (
                              <li key={s} className="rounded bg-amber-50 px-2 py-1 text-xs text-slate-700">
                                “{s}”
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {result.skipped.length > 0 && (
            <div className="text-xs text-slate-500" data-testid="similarity-skipped">
              <p className="font-medium">Metni karşılaştırılamayanlar:</p>
              <ul className="list-inside list-disc">
                {result.skipped.map((s) => (
                  <li key={s.submissionId}>
                    {who(s)} ({s.fileName}): {s.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
