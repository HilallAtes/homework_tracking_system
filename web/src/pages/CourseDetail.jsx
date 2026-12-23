import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarClock,
  ClipboardCheck,
  Copy,
  Download,
  FileQuestion,
  ListChecks,
  Paperclip,
  Pencil,
  Plus,
  Send,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import { useAuth } from '../context/AuthContext';
import AssignmentForm from '../components/AssignmentForm';
import CourseAnnouncements from '../components/CourseAnnouncements';
import CourseAttendance from '../components/CourseAttendance';
import CourseBadges from '../components/CourseBadges';
import CourseInsights from '../components/CourseInsights';
import CourseMaterials from '../components/CourseMaterials';
import DuplicateAssignmentModal from '../components/DuplicateAssignmentModal';
import GroupManager from '../components/GroupManager';
import QuizEditor from '../components/QuizEditor';
import RubricEditor from '../components/RubricEditor';
import Spinner from '../components/Spinner';
import StatusBadge from '../components/StatusBadge';
import { fmtDate } from '../lib/format';

export default function CourseDetail() {
  const { id } = useParams();
  const { role, user } = useAuth();
  const isInstructor = role === 'instructor';
  const [course, setCourse] = useState(null);
  const [assignments, setAssignments] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [mode, setMode] = useState(null); // null | 'new' | assignmentId (düzenleme)
  const [rubricFor, setRubricFor] = useState(null); // rubriği açık ödevin id'si
  const [quizFor, setQuizFor] = useState(null); // quiz düzenleyicisi açık ödevin id'si
  const [groupsFor, setGroupsFor] = useState(null); // grup paneli açık ödevin id'si
  const fileInput = useRef(null);
  const [fileTarget, setFileTarget] = useState(null);
  const [copySource, setCopySource] = useState(null); // "Kopyala" penceresindeki ödev
  const [myCourses, setMyCourses] = useState([]); // kopyalamada hedef ders seçenekleri

  const load = useCallback(async () => {
    try {
      const { course: c } = await services.getCourse(id);
      setCourse(c);
      // Admin ödev listesini göremez (yalnızca eğitmen ve kayıtlı öğrenci)
      if (role !== 'admin') setAssignments((await services.getCourseAssignments(id)).items);
      if (role !== 'student') setStudents((await services.getCourseStudents(id)).items);
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id, role]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  const run = async (fn, okMessage) => {
    try {
      await fn();
      if (okMessage) toast('success', okMessage);
      await load();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  const publish = (a) => {
    if (!window.confirm(`"${a.title}" yayına alınsın mı? Derse kayıtlı tüm öğrencilere bildirim gider.`)) return;
    run(() => services.publishAssignment(a.id), 'Ödev yayınlandı.');
  };
  const openDuplicate = (a) => {
    setCopySource(a);
    services
      .getCourses()
      .then((r) => setMyCourses(r.items))
      .catch(() => setMyCourses([]));
  };
  const duplicate = async ({ courseId, dueAt, title }) => {
    await services.duplicateAssignment(copySource.id, { courseId, dueAt, title });
    setCopySource(null);
    const other = courseId !== course.id ? myCourses.find((c) => c.id === courseId) : null;
    toast('success', other ? `Ödev ${other.code} dersine taslak olarak kopyalandı.` : 'Ödev taslak olarak kopyalandı.');
    await load();
  };
  const remove = (a) => {
    if (!window.confirm(`"${a.title}" silinsin mi? Bu işlem geri alınamaz.`)) return;
    run(() => services.deleteAssignment(a.id), 'Ödev silindi.');
  };
  const pickFile = (a) => {
    setFileTarget(a);
    fileInput.current?.click();
  };
  const uploadFile = (file) => {
    if (!file || !fileTarget) return;
    run(() => services.uploadAssignmentFile(fileTarget.id, file), `"${file.name}" yönerge dosyası olarak eklendi.`);
  };

  if (loading) return <Spinner />;
  if (error || !course) {
    return (
      <div className="space-y-4">
        <Link to="/courses" className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline">
          <ArrowLeft className="h-4 w-4" /> Derslere dön
        </Link>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error || 'Ders bulunamadı.'}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="course-detail">
      <Link to="/courses" className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline">
        <ArrowLeft className="h-4 w-4" /> Derslere dön
      </Link>

      <div className="card flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-xs font-semibold text-indigo-600">
            {course.code} • {course.term}
          </p>
          <h1 className="text-xl font-bold sm:text-2xl">{course.name}</h1>
          <p className="text-sm text-slate-500">
            {course.instructor?.fullName} • {course.studentCount} öğrenci
          </p>
        </div>
        {course.joinCode && (
          <div className="rounded-lg bg-indigo-50 px-3 py-2 text-sm">
            Katılma kodu:{' '}
            <span className="font-mono font-semibold text-indigo-700" data-testid="join-code-value">
              {course.joinCode}
            </span>
          </div>
        )}
        {isInstructor && (
          <button
            className="btn btn-secondary"
            onClick={() =>
              services.downloadGradebook(course.id, course.code).catch((e) => toast('error', getErrorMessage(e)))
            }
          >
            <Download className="h-4 w-4" /> Not çizelgesi (CSV)
          </button>
        )}
      </div>

      {/* Duyurular: dersin eğitmeni ve kayıtlı öğrenciler (admin göremez) */}
      {role !== 'admin' && <CourseAnnouncements courseId={course.id} isInstructor={isInstructor} userId={user?.id} />}

      {/* Materyaller: konular (haftalar) altında ders materyalleri ve konuya bağlı ödevler */}
      {role !== 'admin' && (
        <CourseMaterials
          courseId={course.id}
          isInstructor={isInstructor}
          assignments={assignments}
          onAssignmentsChange={load}
        />
      )}

      {role !== 'admin' && (
        <div className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Ödevler</h2>
            {isInstructor && mode === null && (
              <button className="btn btn-primary" onClick={() => setMode('new')} data-testid="new-assignment">
                <Plus className="h-4 w-4" /> Ödev Ekle
              </button>
            )}
          </div>

          {isInstructor && mode === 'new' && (
            <AssignmentForm
              courseId={course.id}
              submitLabel="Taslak Olarak Oluştur"
              onCancel={() => setMode(null)}
              onSubmit={async (payload) => {
                await services.createAssignment(course.id, payload);
                toast(
                  'success',
                  payload.scheduledPublishAt
                    ? `Ödev oluşturuldu; ${fmtDate(payload.scheduledPublishAt)} tarihinde otomatik yayınlanacak.`
                    : 'Ödev taslak olarak oluşturuldu. Öğrenciler yayınladıktan sonra görür.',
                );
                setMode(null);
                await load();
              }}
            />
          )}

          <input
            ref={fileInput}
            type="file"
            className="hidden"
            onChange={(e) => {
              uploadFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          {assignments.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">Bu derste henüz ödev yok.</p>
          ) : (
            <ul className="divide-y divide-slate-100" data-testid="assignment-list">
              {assignments.map((a) =>
                mode === a.id ? (
                  <li key={a.id} className="py-3">
                    <AssignmentForm
                      courseId={course.id}
                      initial={a}
                      onCancel={() => setMode(null)}
                      onSubmit={async (payload) => {
                        await services.updateAssignment(a.id, payload);
                        toast('success', 'Ödev güncellendi.');
                        setMode(null);
                        await load();
                      }}
                    />
                  </li>
                ) : (
                  <li
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                    data-testid="assignment-row"
                  >
                    <div className="min-w-0">
                      {role === 'student' ? (
                        <Link to={`/assignments/${a.id}`} className="font-medium text-indigo-700 hover:underline">
                          {a.title}
                        </Link>
                      ) : (
                        <p className="font-medium">{a.title}</p>
                      )}
                      <p className="text-xs text-slate-500">
                        {a.kind === 'quiz' && (
                          <span className="badge mr-1 bg-violet-100 text-violet-700" data-testid="quiz-kind-badge">
                            Quiz
                          </span>
                        )}
                        Son teslim: {fmtDate(role === 'student' ? a.effectiveDueAt : a.dueAt)} • Ağırlık {a.weight}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {role === 'student' && <StatusBadge status={a.myStatus} />}
                      {a.isGroup && (
                        <span
                          className="badge inline-flex items-center gap-1 bg-amber-100 text-amber-700"
                          data-testid="group-badge"
                        >
                          <UserRound className="h-3 w-3" /> Grup ödevi
                        </span>
                      )}
                      {isInstructor && (
                        <>
                          <span
                            className={`badge ${a.isPublished ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}
                          >
                            {a.isPublished ? 'Yayında' : 'Taslak'}
                          </span>
                          {a.assignedTo?.type === 'students' && (
                            <span
                              className="badge inline-flex items-center gap-1 bg-violet-100 text-violet-700"
                              data-testid="assignees-badge"
                              title="Yalnızca seçili öğrencilere atandı"
                            >
                              <Users className="h-3 w-3" /> {a.assignedTo.count} öğrenci
                            </span>
                          )}
                          {!a.isPublished && a.scheduledPublishAt && (
                            <span
                              className="badge inline-flex items-center gap-1 bg-sky-100 text-sky-700"
                              data-testid="scheduled-badge"
                              title="Bu zamanda otomatik yayınlanır"
                            >
                              <CalendarClock className="h-3 w-3" /> Planlandı: {fmtDate(a.scheduledPublishAt)}
                            </span>
                          )}
                          {!a.isPublished && (
                            <button
                              className="btn btn-secondary !px-2 !py-1 text-xs"
                              onClick={() => publish(a)}
                              data-testid="publish-assignment"
                            >
                              <Send className="h-3.5 w-3.5" /> Yayınla
                            </button>
                          )}
                          <button
                            className="btn btn-secondary !px-2 !py-1 text-xs"
                            onClick={() => setMode(a.id)}
                            aria-label="Düzenle"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            className="btn btn-secondary !px-2 !py-1 text-xs"
                            onClick={() => openDuplicate(a)}
                            title="Ödevi kopyala"
                            data-testid="duplicate-assignment"
                          >
                            <Copy className="h-3.5 w-3.5" /> Kopyala
                          </button>
                          {a.kind === 'quiz' ? (
                            <button
                              className="btn btn-secondary !px-2 !py-1 text-xs"
                              onClick={() => setQuizFor(quizFor === a.id ? null : a.id)}
                              title="Quiz soruları"
                              data-testid="open-quiz"
                            >
                              <FileQuestion className="h-3.5 w-3.5" /> Quiz
                            </button>
                          ) : (
                            <button
                              className="btn btn-secondary !px-2 !py-1 text-xs"
                              onClick={() => setRubricFor(rubricFor === a.id ? null : a.id)}
                              title="Rubrik"
                              aria-label="Rubrik"
                              data-testid="open-rubric"
                            >
                              <ListChecks className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {a.isGroup && (
                            <button
                              className="btn btn-secondary !px-2 !py-1 text-xs"
                              onClick={() => setGroupsFor(groupsFor === a.id ? null : a.id)}
                              title="Grupları yönet"
                              data-testid="open-groups"
                            >
                              <Users className="h-3.5 w-3.5" /> Gruplar
                            </button>
                          )}
                          <button
                            className="btn btn-secondary !px-2 !py-1 text-xs"
                            onClick={() => pickFile(a)}
                            title="Yönerge dosyası ekle"
                            aria-label="Yönerge dosyası ekle"
                          >
                            <Paperclip className="h-3.5 w-3.5" />
                          </button>
                          <button
                            className="btn btn-secondary !px-2 !py-1 text-xs text-red-600"
                            onClick={() => remove(a)}
                            aria-label="Sil"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                          {a.isPublished && (
                            <Link
                              to={`/grading/${a.id}`}
                              className="btn btn-primary !px-2 !py-1 text-xs"
                              data-testid="grade-assignment"
                            >
                              <ClipboardCheck className="h-3.5 w-3.5" /> Notlandır
                            </Link>
                          )}
                        </>
                      )}
                    </div>
                    {isInstructor && quizFor === a.id && a.kind === 'quiz' && (
                      <div className="w-full">
                        <QuizEditor assignment={a} onClose={() => setQuizFor(null)} />
                      </div>
                    )}
                    {isInstructor && rubricFor === a.id && (
                      <div className="w-full">
                        <RubricEditor assignment={a} onClose={() => setRubricFor(null)} />
                      </div>
                    )}
                    {isInstructor && a.isGroup && groupsFor === a.id && (
                      <div className="w-full">
                        <GroupManager assignment={a} onClose={() => setGroupsFor(null)} />
                      </div>
                    )}
                  </li>
                ),
              )}
            </ul>
          )}
        </div>
      )}

      {isInstructor && (
        <DuplicateAssignmentModal
          open={copySource !== null}
          assignment={copySource}
          courses={myCourses}
          onClose={() => setCopySource(null)}
          onSave={duplicate}
        />
      )}

      {/* Yoklama: eğitmen oturum açar ve işaretler; öğrenci kodla katılır, kendi geçmişini görür */}
      {role !== 'admin' && (
        <CourseAttendance courseId={course.id} courseCode={course.code} isInstructor={isInstructor} />
      )}

      {/* Rozetler: eğitmen ders rozeti oluşturur ve verir; öğrenci dersteki rozetlerini görür */}
      {role !== 'admin' && <CourseBadges courseId={course.id} isInstructor={isInstructor} students={students} />}

      <CourseInsights courseId={course.id} />

      {role !== 'student' && (
        <div className="card">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold">
            <Users className="h-5 w-5" /> Öğrenciler
          </h2>
          {students.length === 0 ? (
            <p className="text-sm text-slate-500">Bu derse henüz öğrenci katılmadı.</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {students.map((s) => (
                <li key={s.id} className="min-w-0 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                  <p className="truncate font-medium">{s.fullName}</p>
                  <p className="truncate text-xs text-slate-500">{s.email}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
