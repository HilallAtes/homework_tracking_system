import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, BadgeCheck, Download, FileText, TimerReset, Users } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import CountdownTimer from '../components/CountdownTimer';
import FileUploadProgress from '../components/FileUploadProgress';
import FeedbackThread from '../components/FeedbackThread';
import { PeerReviewStudentCard } from '../components/PeerReview';
import { PrivateCommentsCard } from '../components/PrivateComments';
import QuizTaker from '../components/QuizTaker';
import Spinner from '../components/Spinner';
import StatusBadge from '../components/StatusBadge';
import { bytesToMB, extLabel, fmtDate, fmtSize } from '../lib/format';

const LATE_POLICY_TEXT = (a) =>
  a.latePolicy === 'penalty'
    ? `Süre bitince ${a.lateWindowHours} saat daha geç teslim kabul edilir; geç teslime %${a.latePenaltyPercent} ceza uygulanır.`
    : 'Süre bitince teslim kapanır.';

/* Ödevin rubriği: ölçütler, puanları ve performans düzeyleri */
function RubricView({ criteria, maxPoints }) {
  return (
    <div className="card" data-testid="rubric-view">
      <h2 className="mb-1 text-lg font-semibold">Dereceli puanlama anahtarı (rubrik)</h2>
      <p className="mb-3 text-xs text-slate-500">
        Ödeviniz bu ölçütlere göre {maxPoints} puan üzerinden değerlendirilir.
      </p>
      <ul className="divide-y divide-slate-100">
        {criteria.map((c) => (
          <li key={c.id} className="py-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium">{c.title}</p>
                {c.description && <p className="text-xs text-slate-500">{c.description}</p>}
              </div>
              <span className="badge shrink-0 bg-slate-100 text-slate-700">{c.maxPoints} puan</span>
            </div>
            {c.levels.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {c.levels.map((l, i) => (
                  <span key={i} className="rounded-full border border-slate-200 px-2 py-0.5 text-xs text-slate-600">
                    {l.label}: {l.points}
                  </span>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* Notun ölçüt bazında dökümü */
function RubricBreakdown({ criteria, scores }) {
  const byId = new Map(criteria.map((c) => [c.id, c]));
  return (
    <table className="w-full text-left text-xs" data-testid="rubric-breakdown">
      <tbody className="divide-y divide-slate-100">
        {scores.map((s) => {
          const c = byId.get(s.criterionId);
          return (
            <tr key={s.criterionId}>
              <td className="py-1 pr-2 font-medium">{c?.title ?? 'Ölçüt'}</td>
              <td className="py-1 pr-2 whitespace-nowrap">
                {s.points}
                {c && ` / ${c.maxPoints}`}
              </td>
              <td className="py-1 text-slate-500">{s.comment}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default function AssignmentDetail() {
  const { id } = useParams();
  const [assignment, setAssignment] = useState(null);
  const [history, setHistory] = useState([]);
  const [rubric, setRubric] = useState([]);
  const [myGroup, setMyGroup] = useState(null); // grup ödevinde { group } (grupsuzsa group: null)
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false);
  const [serverClosed, setServerClosed] = useState(false);

  const load = useCallback(async () => {
    try {
      const sentAt = Date.now();
      const [{ assignment: a }, mine, time, rub] = await Promise.all([
        services.getAssignment(id),
        services.getMySubmissions(id),
        services.getServerTime(),
        // Rubrik yüklenemezse sayfa yine açılır
        services.getRubric(id).catch(() => ({ rubric: { criteria: [] } })),
      ]);
      // Sunucu saati farkı (GET /api/time): geri sayım istemci saatine değil sunucuya göre işler.
      // İstek süresinin yarısı kadar düzeltme yapılır.
      const receivedAt = Date.now();
      setOffset(new Date(time.now).getTime() - (sentAt + receivedAt) / 2);
      // Grup ödevinde öğrencinin grubu; yüklenemezse sayfa yine açılır
      setMyGroup(a.isGroup ? await services.getMyGroup(id).catch(() => null) : null);
      setAssignment(a);
      setHistory(mine.items);
      setRubric(rub.rubric.criteria);
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  if (loading) return <Spinner />;
  if (error || !assignment) {
    return (
      <div className="space-y-4">
        <Link to="/courses" className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline">
          <ArrowLeft className="h-4 w-4" /> Derslere dön
        </Link>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error || 'Ödev yüklenemedi.'}</p>
      </div>
    );
  }

  const a = assignment;
  const isQuiz = a.kind === 'quiz';
  const hasExtension = new Date(a.effectiveDueAt).getTime() > new Date(a.dueAt).getTime();
  // Geç teslim penceresi açıksa yükleme, pencere bitene kadar açık kalır (son karar sunucuda)
  const lateWindowMs = a.latePolicy === 'penalty' ? a.lateWindowHours * 3600e3 : 0;
  const lateUntil = lateWindowMs ? new Date(new Date(a.effectiveDueAt).getTime() + lateWindowMs).toISOString() : null;
  // Grup ödevinde grubu olmayan öğrenci teslim edemez (sunucu 409 NO_GROUP döner)
  const noGroup = a.isGroup && myGroup !== null && !myGroup.group;

  return (
    <div className="mx-auto max-w-4xl space-y-6" data-testid="assignment-detail">
      <Link
        to={`/courses/${a.courseId}`}
        className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline"
      >
        <ArrowLeft className="h-4 w-4" /> Derse dön
      </Link>

      <div className="card">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h1 className="text-xl font-bold sm:text-2xl" data-testid="assignment-title">
            {a.title}
          </h1>
          <StatusBadge status={a.excused && a.myStatus === 'missing' ? 'excused' : a.myStatus} />
        </div>
        <p className="mt-3 whitespace-pre-line break-words text-slate-600">{a.description || 'Açıklama girilmemiş.'}</p>
        <div className="mt-4 flex flex-wrap gap-2 text-xs">
          <span className="badge bg-slate-100 text-slate-700">Son teslim: {fmtDate(a.dueAt)}</span>
          {isQuiz ? (
            <span className="badge bg-violet-100 text-violet-700" data-testid="quiz-badge">
              Quiz
            </span>
          ) : (
            <>
              <span className="badge bg-slate-100 text-slate-700">Formatlar: {extLabel(a.allowedExtensions)}</span>
              <span className="badge bg-slate-100 text-slate-700">Maks. {bytesToMB(a.maxFileSizeBytes)} MB</span>
            </>
          )}
          <span className="badge bg-slate-100 text-slate-700">Ağırlık: {a.weight}</span>
        </div>
        <p className="mt-2 text-xs text-slate-500">{LATE_POLICY_TEXT(a)}</p>
        {a.files?.length > 0 && (
          <div className="mt-4 space-y-1">
            <p className="text-sm font-medium">Yönerge dosyaları</p>
            {a.files.map((f) => (
              <button
                key={f.id}
                type="button"
                className="flex items-center gap-2 text-sm text-indigo-600 hover:underline"
                onClick={() =>
                  services.downloadAssignmentFile(f.id, f.originalName).catch((e) => toast('error', getErrorMessage(e)))
                }
              >
                <Download className="h-4 w-4" /> {f.originalName}{' '}
                <span className="text-xs text-slate-400">({fmtSize(f.sizeBytes)})</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {a.excused && (
        <div
          className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-800"
          data-testid="excused-banner"
        >
          <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Bu ödevden muaf tutuldunuz. Ödev ortalamanıza girmez; yine de inceleyebilirsiniz.</span>
        </div>
      )}

      {a.isGroup && (
        <div
          className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
            noGroup ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-indigo-200 bg-indigo-50 text-indigo-800'
          }`}
          data-testid="my-group"
        >
          <Users className="mt-0.5 h-4 w-4 shrink-0" />
          {myGroup?.group ? (
            <span>
              Grup ödevi. Grubun: <b>{myGroup.group.name}</b> ({myGroup.group.members.map((m) => m.fullName).join(', ')}
              ). Grubun herhangi bir üyesi grup adına teslim eder; not tüm üyelere geçer.
            </span>
          ) : noGroup ? (
            <span>Bu bir grup ödevi ve henüz bir gruba eklenmediniz. Teslim için eğitmeninizle iletişime geçin.</span>
          ) : (
            <span>Bu bir grup ödevidir.</span>
          )}
        </div>
      )}

      {rubric.length > 0 && <RubricView criteria={rubric} maxPoints={a.maxPoints} />}

      <CountdownTimer
        deadline={a.effectiveDueAt}
        extensionUntil={lateUntil}
        extensionLabel={`Teslim tarihi geçti; geç teslim süresindesiniz (%${a.latePenaltyPercent} ceza).`}
        serverOffset={offset}
        onStatusChange={setLocked}
      />

      {hasExtension && (
        <div className="flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-700">
          <TimerReset className="h-4 w-4 shrink-0" />
          Size özel ek süre tanımlandı: {fmtDate(a.effectiveDueAt)} tarihine kadar teslim edebilirsiniz.
        </div>
      )}

      {isQuiz && <QuizTaker assignment={a} serverOffset={offset} closed={locked} />}

      {!isQuiz && (
        <div className="card">
          <h2 className="mb-4 text-lg font-semibold">Ödev Teslimi</h2>
          <FileUploadProgress
            allowedExtensions={a.allowedExtensions}
            maxSizeBytes={a.maxFileSizeBytes}
            disabled={locked || serverClosed || noGroup}
            disabledMessage={
              noGroup ? 'Bir gruba eklenmediğiniz için teslim yapamazsınız' : 'Teslim Süresi Doldu — dosya yüklenemez'
            }
            onUpload={(file, opts) => services.submitAssignment(id, file, opts)}
            onSuccess={load}
            onDeadlinePassed={() => setServerClosed(true)}
          />
          <p className="mt-2 text-xs text-slate-500">
            Her yükleme yeni bir sürüm oluşturur; notlandırmaya yalnızca son sürüm girer.
            {a.isGroup && ' Grup ödevinde sürümler grubun ortak geçmişidir.'}
          </p>
        </div>
      )}

      {!isQuiz && (
        <div className="card" data-testid="submission-history">
          <h2 className="mb-4 text-lg font-semibold">Teslim Geçmişi</h2>
          {history.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-500">
              {a.isGroup ? 'Grubunuz henüz teslim yapmadı.' : 'Henüz teslim yapmadınız.'}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {history.map((s, i) => (
                <li key={s.id} className="space-y-2 py-3" data-testid="history-item">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <FileText className="h-5 w-5 shrink-0 text-slate-400" />
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-1 text-sm font-medium">
                          <span className="badge bg-slate-100 text-slate-700">Sürüm {s.version}</span>
                          {s.file ? (
                            <button
                              type="button"
                              className="truncate text-indigo-600 hover:underline"
                              onClick={() =>
                                services
                                  .downloadSubmissionFile(s.file.id, s.file.originalName)
                                  .catch((e) => toast('error', getErrorMessage(e)))
                              }
                            >
                              {s.file.originalName}
                            </button>
                          ) : (
                            <span className="text-slate-400">dosya yok</span>
                          )}
                          {i === 0 && <span className="badge bg-indigo-100 text-indigo-700">Güncel</span>}
                          {s.isLate && <span className="badge bg-amber-100 text-amber-700">Geç</span>}
                        </p>
                        <p className="text-xs text-slate-500">
                          {fmtDate(s.submittedAt)} {s.file && `• ${fmtSize(s.file.sizeBytes)}`}
                          {s.submittedBy && ` • Yükleyen: ${s.submittedBy.fullName}`}
                        </p>
                      </div>
                    </div>
                    {s.grade ? (
                      <span className="badge bg-emerald-100 text-sm text-emerald-700" data-testid="history-grade">
                        Not: {s.grade.finalPoints}/{a.maxPoints}
                        {s.grade.latePenaltyApplied > 0 && ` (−${s.grade.latePenaltyApplied} ceza)`}
                      </span>
                    ) : (
                      i === 0 && (
                        <span className="badge bg-amber-100 text-amber-700" data-testid="grade-pending">
                          Not henüz geri verilmedi
                        </span>
                      )
                    )}
                  </div>
                  {s.grade?.rubricScores?.length > 0 && (
                    <RubricBreakdown criteria={rubric} scores={s.grade.rubricScores} />
                  )}
                  {s.grade && <FeedbackThread gradeId={s.grade.id} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {!isQuiz && !a.isGroup && <PeerReviewStudentCard assignmentId={a.id} />}

      <PrivateCommentsCard assignmentId={a.id} />
    </div>
  );
}
