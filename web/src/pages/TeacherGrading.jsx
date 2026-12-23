import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BadgeCheck,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Lock,
  Send,
  TimerReset,
  Undo2,
} from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import ExtensionModal from '../components/ExtensionModal';
import FeedbackThread from '../components/FeedbackThread';
import GradeForm from '../components/GradeForm';
import GradeStatsCard from '../components/GradeStatsCard';
import { PeerReviewPanel } from '../components/PeerReview';
import PrivateComments from '../components/PrivateComments';
import QuizAttemptReview from '../components/QuizAttemptReview';
import SimilarityPanel from '../components/SimilarityPanel';
import Spinner from '../components/Spinner';
import StatusBadge from '../components/StatusBadge';
import { fmtDate, fmtSize } from '../lib/format';

/* /grading — eğitmenin tüm derslerindeki yayındaki ödevler */
function AssignmentIndex() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const { items: courses } = await services.getCourses();
        const lists = await Promise.all(
          courses.map(async (c) =>
            (await services.getCourseAssignments(c.id)).items
              .filter((a) => a.isPublished)
              .map((a) => ({ ...a, course: c })),
          ),
        );
        setRows(lists.flat().sort((a, b) => new Date(b.dueAt) - new Date(a.dueAt)));
      } catch (e) {
        setError(getErrorMessage(e));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) return <Spinner />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Notlandırma</h1>
        <p className="text-sm text-slate-500">Notlandırmak istediğiniz ödevi seçin. Taslak ödevler burada görünmez.</p>
      </div>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-sm">
          <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr>
              <th className="py-2 pr-4">Ödev</th>
              <th className="py-2 pr-4">Ders</th>
              <th className="py-2 pr-4">Son Teslim</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((a) => (
              <tr key={a.id}>
                <td className="py-3 pr-4 font-medium">{a.title}</td>
                <td className="py-3 pr-4 text-slate-600">{a.course.code}</td>
                <td className="py-3 pr-4 text-slate-600">{fmtDate(a.dueAt)}</td>
                <td className="py-3 text-right">
                  <Link to={`/grading/${a.id}`} className="btn btn-primary !py-1" data-testid="grade-assignment">
                    Notlandır
                  </Link>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="py-8 text-center text-slate-500">
                  Yayında ödev bulunmuyor.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* Öğrenci başına araçlar: muaf tutma ve özel yorumlar (grup ödevinde her üye için ayrı) */
function StudentTools({ assignmentId, student, excused, comments, open, onToggle, onExcuse, showName }) {
  const [busy, setBusy] = useState(false);
  const toggleExcuse = async () => {
    setBusy(true);
    try {
      await onExcuse(student, !excused);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-testid="student-tools">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {showName && <span className="font-medium text-slate-700">{student.fullName}</span>}
        {excused && (
          <span className="badge bg-sky-100 text-sky-700" data-testid="excused-badge">
            Muaf
          </span>
        )}
        <button
          type="button"
          className="inline-flex items-center gap-1 text-slate-600 hover:text-indigo-600 disabled:opacity-50"
          onClick={toggleExcuse}
          disabled={busy}
          data-testid="toggle-excuse"
        >
          {excused ? <Undo2 className="h-3.5 w-3.5" /> : <BadgeCheck className="h-3.5 w-3.5" />}
          {excused ? 'Muafiyeti kaldır' : 'Muaf tut'}
        </button>
        <button
          type="button"
          className="inline-flex items-center gap-1 text-slate-600 hover:text-indigo-600"
          onClick={onToggle}
          data-testid="toggle-private-comments"
        >
          <Lock className="h-3.5 w-3.5" />
          Özel yorumlar{comments?.count ? ` (${comments.count})` : ''}
          {comments?.awaitingReply && (
            <span className="badge bg-amber-100 text-amber-700" data-testid="awaiting-reply">
              Cevap bekliyor
            </span>
          )}
          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>
      {open && (
        <div className="mt-2">
          <PrivateComments assignmentId={assignmentId} studentId={student.id} />
        </div>
      )}
    </div>
  );
}

// Satır öğrenci ya da (grup ödevinde) grup olabilir
const rowKey = (r) => (r.group ? `g${r.group.id}` : `s${r.student.id}`);
const rowName = (r) => (r.group ? `${r.group.name} grubu` : r.student.fullName);

/* /grading/:assignmentId — dersteki her öğrenci (grup ödevinde her grup) için bir satır (GET /assignments/:id/submissions) */
function GradingTable({ assignmentId }) {
  const [assignment, setAssignment] = useState(null);
  const [rubric, setRubric] = useState([]);
  const [items, setItems] = useState([]);
  const [ungrouped, setUngrouped] = useState([]); // grup ödevinde grupsuz öğrenciler
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [extRow, setExtRow] = useState(null);
  const [openFeedback, setOpenFeedback] = useState(null);
  const [reloads, setReloads] = useState(0);
  const [returning, setReturning] = useState(false);
  // Quiz: teslim kimliği → deneme (GET /assignments/:id/quiz/attempts)
  const [quizAttempts, setQuizAttempts] = useState({});
  const [openQuiz, setOpenQuiz] = useState(null);
  // Özel yorumlar: öğrenci kimliği → { count, awaitingReply }; açık konuşmanın öğrencisi
  const [commentSummary, setCommentSummary] = useState({});
  const [openComments, setOpenComments] = useState(null);

  const load = useCallback(async () => {
    try {
      const [{ assignment: a }, { items: list, ungroupedStudents }, { rubric: r }, summary] = await Promise.all([
        services.getAssignment(assignmentId),
        services.getAssignmentSubmissions(assignmentId, filter),
        services.getRubric(assignmentId),
        // Özet yüklenemezse sayfa yine açılır
        services.getPrivateCommentSummary(assignmentId).catch(() => ({ items: [] })),
      ]);
      setCommentSummary(Object.fromEntries(summary.items.map((s) => [s.student.id, s])));
      if (a.kind === 'quiz') {
        const { items: attempts } = await services.getQuizAttempts(assignmentId);
        setQuizAttempts(Object.fromEntries(attempts.filter((t) => t.submissionId).map((t) => [t.submissionId, t])));
      }
      setAssignment(a);
      setRubric(r.criteria);
      setItems(list);
      setUngrouped(ungroupedStudents ?? []);
      setReloads((n) => n + 1);
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [assignmentId, filter]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <Spinner />;
  if (error || !assignment) {
    return (
      <div className="space-y-4">
        <Link to="/grading" className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline">
          <ArrowLeft className="h-4 w-4" /> Geri
        </Link>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error || 'Ödev bulunamadı.'}</p>
      </div>
    );
  }

  const isQuiz = assignment.kind === 'quiz';
  const submitted = items.filter((r) => r.latestSubmission).length;
  const graded = items.filter((r) => r.grade).length;
  const drafts = items.filter((r) => r.grade && !r.grade.returnedAt);

  // Öğrenciyi ödevden muaf tutar ya da muafiyeti kaldırır (muaf ödev ortalamaya girmez)
  const setExcused = async (student, excused) => {
    try {
      if (excused) await services.excuseStudent(assignment.id, student.id);
      else await services.unexcuseStudent(assignment.id, student.id);
      toast(
        'success',
        excused ? `${student.fullName} bu ödevden muaf tutuldu.` : `${student.fullName} için muafiyet kaldırıldı.`,
      );
      await load();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  const toolsFor = (student, excused, showName = false) => (
    <StudentTools
      key={student.id}
      assignmentId={assignment.id}
      student={student}
      excused={excused}
      comments={commentSummary[student.id]}
      open={openComments === student.id}
      onToggle={() => setOpenComments(openComments === student.id ? null : student.id)}
      onExcuse={setExcused}
      showName={showName}
    />
  );

  // Taslak notları öğrencilere açar; ids verilmezse ödevdeki tüm taslaklar (sunucu karar verir)
  const returnGrades = async (ids) => {
    setReturning(true);
    try {
      const { returnedCount } = await services.returnAssignmentGrades(assignment.id, ids);
      toast('success', returnedCount > 0 ? `${returnedCount} not geri verildi.` : 'Geri verilecek taslak not yok.');
      await load();
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      setReturning(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="grading-table">
      <Link
        to={`/courses/${assignment.courseId}`}
        className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline"
      >
        <ArrowLeft className="h-4 w-4" /> Derse dön
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold sm:text-2xl">{assignment.title}</h1>
          <p className="text-sm text-slate-500">
            Son teslim: {fmtDate(assignment.dueAt)} • {submitted} teslim • {graded} notlu
            {drafts.length > 0 && ` • ${drafts.length} taslak`}
            {assignment.latePolicy === 'penalty' &&
              ` • geç teslime %${assignment.latePenaltyPercent} ceza (sunucu hesaplar)`}
            {rubric.length > 0 && !isQuiz && ` • rubrikle notlandırılır (${rubric.length} ölçüt)`}
            {isQuiz && ' • quiz: objektif sorular otomatik puanlanır, açık uçlu soruları siz puanlarsınız'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {drafts.length > 0 && (
            <button
              className="btn btn-primary"
              onClick={() =>
                returnGrades(
                  filter === 'all' || filter === 'draft' ? undefined : drafts.map((r) => r.latestSubmission.id),
                )
              }
              disabled={returning}
              data-testid="return-all"
            >
              {returning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{' '}
              {`Tümünü geri ver (${drafts.length})`}
            </button>
          )}
          <select
            className="input !w-auto"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="Filtre"
            data-testid="grading-filter"
          >
            <option value="all">Tümü</option>
            <option value="ungraded">Notlanmamış</option>
            <option value="draft">Geri verilmemiş</option>
            <option value="late">Geç teslim</option>
          </select>
        </div>
      </div>

      {assignment.isGroup && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" data-testid="group-grading-info">
          Grup ödevi: her satır bir gruptur; girdiğiniz not grubun tüm üyelerine geçer.
          {ungrouped.length > 0 &&
            ` Grupsuz öğrenciler (teslim yapamaz): ${ungrouped.map((s) => s.fullName).join(', ')}.`}
        </p>
      )}

      <GradeStatsCard assignmentId={assignment.id} refreshKey={reloads} />
      <SimilarityPanel assignmentId={assignment.id} />
      {!isQuiz && !assignment.isGroup && <PeerReviewPanel assignment={assignment} />}

      <div className="space-y-3">
        {items.length === 0 && (
          <div className="card py-8 text-center text-slate-500">
            {assignment.isGroup ? 'Bu filtreye uyan grup yok.' : 'Bu filtreye uyan öğrenci yok.'}
          </div>
        )}
        {items.map((r) => (
          <div key={rowKey(r)} className="card space-y-3 !p-4" data-testid="grading-row">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                {r.group ? (
                  <>
                    <p className="font-medium" data-testid="grading-group-name">
                      {r.group.name}
                    </p>
                    <p className="text-xs text-slate-500" data-testid="grading-group-members">
                      {r.group.members.length > 0 ? r.group.members.map((m) => m.fullName).join(', ') : 'Üye yok'}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-medium">{r.student.fullName}</p>
                    <p className="truncate text-xs text-slate-500">{r.student.email}</p>
                  </>
                )}
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                  <StatusBadge status={r.status} />
                  {r.extension && (
                    <span className="badge bg-indigo-100 text-indigo-700">
                      Ek süre: {fmtDate(r.extension.newDueAt)}
                    </span>
                  )}
                </div>
                {r.student && <div className="mt-2">{toolsFor(r.student, r.excused)}</div>}
              </div>
              <button
                className="btn btn-secondary !px-2 !py-1 text-xs"
                onClick={() => setExtRow(r)}
                disabled={r.group && r.group.members.length === 0}
                data-testid="open-extension"
              >
                <TimerReset className="h-3.5 w-3.5" /> Ek süre
              </button>
            </div>

            {r.latestSubmission ? (
              <div className="flex flex-wrap items-start justify-between gap-3 border-t border-slate-100 pt-3">
                <div className="min-w-0 text-sm">
                  {isQuiz ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                      onClick={() => setOpenQuiz(openQuiz === r.latestSubmission.id ? null : r.latestSubmission.id)}
                      data-testid="open-quiz-attempt"
                    >
                      {openQuiz === r.latestSubmission.id ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                      Quiz cevapları
                      {quizAttempts[r.latestSubmission.id]?.needsReview && (
                        <span className="badge bg-amber-100 text-amber-700">İnceleme bekliyor</span>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="inline-flex max-w-full items-center gap-1 text-indigo-600 hover:underline"
                      onClick={() =>
                        services
                          .downloadSubmissionFile(r.latestSubmission.file.id, r.latestSubmission.file.originalName)
                          .catch((e) => toast('error', getErrorMessage(e)))
                      }
                      disabled={!r.latestSubmission.file}
                    >
                      <Download className="h-4 w-4 shrink-0" />
                      <span className="truncate">{r.latestSubmission.file?.originalName || 'dosya yok'}</span>
                    </button>
                  )}
                  <p className="text-xs text-slate-500">
                    Sürüm {r.latestSubmission.version} • {fmtDate(r.latestSubmission.submittedAt)}
                    {r.latestSubmission.submittedBy && ` • Yükleyen: ${r.latestSubmission.submittedBy.fullName}`}
                    {r.latestSubmission.file && ` • ${fmtSize(r.latestSubmission.file.sizeBytes)}`}
                  </p>
                  {r.grade && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span data-testid="grade-final">
                        Puan {r.grade.points}
                        {r.grade.latePenaltyApplied > 0 && ` − ${r.grade.latePenaltyApplied} ceza`} ={' '}
                        <b>{r.grade.finalPoints}</b>
                      </span>
                      {r.grade.returnedAt ? (
                        <span
                          className="badge bg-emerald-100 text-emerald-700"
                          title={`Geri verildi: ${fmtDate(r.grade.returnedAt)}`}
                          data-testid="grade-state"
                        >
                          Geri verildi
                        </span>
                      ) : (
                        <>
                          <span
                            className="badge bg-slate-100 text-slate-600"
                            title="Öğrenci bu notu henüz göremez"
                            data-testid="grade-state"
                          >
                            Taslak
                          </span>
                          <button
                            type="button"
                            className="text-indigo-600 hover:underline disabled:opacity-50"
                            disabled={returning}
                            onClick={() => returnGrades([r.latestSubmission.id])}
                            data-testid="return-one"
                          >
                            Geri ver
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
                {!isQuiz && (
                  <GradeForm
                    initialPoints={r.grade?.points}
                    maxPoints={assignment.maxPoints}
                    rubric={rubric}
                    initialRubricScores={r.grade?.rubricScores}
                    returned={Boolean(r.grade?.returnedAt)}
                    onSave={async (points, rubricScores, opts) => {
                      const res = await services.gradeSubmission(r.latestSubmission.id, points, rubricScores, opts);
                      await load();
                      return res;
                    }}
                  />
                )}
                {isQuiz && openQuiz === r.latestSubmission.id && quizAttempts[r.latestSubmission.id] && (
                  <div className="w-full">
                    <QuizAttemptReview
                      assignmentId={assignment.id}
                      attempt={quizAttempts[r.latestSubmission.id]}
                      onSaved={load}
                    />
                  </div>
                )}
              </div>
            ) : (
              <p className="border-t border-slate-100 pt-3 text-sm text-slate-500">Teslim yok.</p>
            )}

            {r.group && r.group.members.length > 0 && (
              <div className="space-y-2 border-t border-slate-100 pt-3" data-testid="group-member-tools">
                {r.group.members.map((m) => toolsFor(m, m.excused, true))}
              </div>
            )}

            {r.grade && (
              <div>
                <button
                  type="button"
                  className="flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-indigo-600"
                  onClick={() => setOpenFeedback(openFeedback === r.grade.id ? null : r.grade.id)}
                >
                  {openFeedback === r.grade.id ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                  Geri bildirim
                </button>
                {openFeedback === r.grade.id && (
                  <div className="mt-2">
                    <FeedbackThread gradeId={r.grade.id} />
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <ExtensionModal
        open={Boolean(extRow)}
        onClose={() => setExtRow(null)}
        studentName={extRow && rowName(extRow)}
        assignmentTitle={assignment.title}
        deadline={assignment.dueAt}
        currentExtension={extRow?.extension?.newDueAt}
        onSave={async (newDueAt) => {
          // Grup satırında ek süre tüm üyelere verilir (grubun ek süresi üyelerinkinin en geç olanıdır)
          const ids = extRow.group ? extRow.group.members.map((m) => m.id) : [extRow.student.id];
          for (const sid of ids) await services.setExtension(assignment.id, sid, newDueAt);
          toast('success', `${rowName(extRow)} için ek süre kaydedildi.`);
          setExtRow(null);
          await load();
        }}
      />
    </div>
  );
}

export default function TeacherGrading() {
  const { assignmentId } = useParams();
  return assignmentId ? <GradingTable assignmentId={assignmentId} /> : <AssignmentIndex />;
}
