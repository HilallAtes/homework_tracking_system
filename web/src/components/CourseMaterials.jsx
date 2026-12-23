import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Download,
  Eye,
  EyeOff,
  FileText,
  FolderPlus,
  Link2,
  Pencil,
  Plus,
  Send,
  Trash2,
  X,
  ArrowDown,
  ArrowUp,
} from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import { fmtDate } from '../lib/format';

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 10000;
const NO_TOPIC = 'none';
const ACCEPT = '.pdf,.pptx,.ppt,.docx,.doc,.xlsx,.xls,.zip,.png,.jpg,.jpeg,.txt,.md,.csv';

const isHttpUrl = (s) => {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
};

const fmtSize = (n) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

/* Materyal oluşturma/düzenleme formu (yalnızca eğitmen) */
function MaterialForm({ initial, topics, defaultTopicId, onSubmit, onCancel, onRemoveFile }) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [links, setLinks] = useState((initial?.links ?? []).join('\n'));
  const [topicId, setTopicId] = useState(
    String(initial ? (initial.topicId ?? NO_TOPIC) : (defaultTopicId ?? NO_TOPIC)),
  );
  const [publishNow, setPublishNow] = useState(false);
  const [files, setFiles] = useState([]);
  const [saving, setSaving] = useState(false);
  const idSuffix = initial?.id ?? 'new';

  const submit = async (e) => {
    e.preventDefault();
    const linkList = links
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (!title.trim()) {
      toast('error', 'Başlık boş olamaz.');
      return;
    }
    const bad = linkList.find((l) => !isHttpUrl(l));
    if (bad) {
      toast('error', `Geçersiz bağlantı: ${bad} (http:// veya https:// ile başlamalı)`);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        links: linkList,
        topicId: topicId === NO_TOPIC ? null : Number(topicId),
      };
      if (!initial) payload.isPublished = publishNow;
      await onSubmit(payload, files);
    } catch (err) {
      toast('error', getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg bg-slate-50 p-3" data-testid="material-form">
      <div>
        <label className="label" htmlFor={`mat-title-${idSuffix}`}>
          Başlık
        </label>
        <input
          id={`mat-title-${idSuffix}`}
          className="input"
          value={title}
          maxLength={TITLE_MAX}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Ör. Giriş slaytları"
        />
      </div>
      <div>
        <label className="label" htmlFor={`mat-desc-${idSuffix}`}>
          Açıklama
        </label>
        <textarea
          id={`mat-desc-${idSuffix}`}
          className="input min-h-[72px]"
          value={description}
          maxLength={DESCRIPTION_MAX}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="İsteğe bağlı"
        />
      </div>
      <div>
        <label className="label" htmlFor={`mat-links-${idSuffix}`}>
          Bağlantılar (her satıra bir adres)
        </label>
        <textarea
          id={`mat-links-${idSuffix}`}
          className="input min-h-[56px] font-mono text-xs"
          value={links}
          onChange={(e) => setLinks(e.target.value)}
          placeholder="https://..."
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={`mat-topic-${idSuffix}`}>
            Konu
          </label>
          <select
            id={`mat-topic-${idSuffix}`}
            className="input"
            value={topicId}
            onChange={(e) => setTopicId(e.target.value)}
          >
            <option value={NO_TOPIC}>Konusuz</option>
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`mat-files-${idSuffix}`}>
            Dosya ekle
          </label>
          <input
            id={`mat-files-${idSuffix}`}
            type="file"
            multiple
            accept={ACCEPT}
            className="block w-full text-sm"
            onChange={(e) => setFiles([...(e.target.files ?? [])])}
          />
        </div>
      </div>
      {initial?.files?.length > 0 && (
        <ul className="space-y-1 text-sm">
          {initial.files.map((f) => (
            <li key={f.id} className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-slate-400" /> {f.originalName}
              <button
                type="button"
                className="text-slate-400 hover:text-red-600"
                onClick={() => onRemoveFile(f)}
                aria-label={`${f.originalName} dosyasını kaldır`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!initial ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={publishNow} onChange={(e) => setPublishNow(e.target.checked)} />
            Hemen yayınla (öğrencilere bildirim gider)
          </label>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Vazgeç
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving} data-testid="material-submit">
            {initial ? 'Kaydet' : publishNow ? 'Yayınla' : 'Taslak olarak kaydet'}
          </button>
        </div>
      </div>
    </form>
  );
}

/* Eğitmen: materyali kimlerin açtığı */
function ViewList({ materialId }) {
  const [items, setItems] = useState(null);
  useEffect(() => {
    services
      .getMaterialViews(materialId)
      .then((r) => setItems(r.items))
      .catch((e) => {
        toast('error', getErrorMessage(e));
        setItems([]);
      });
  }, [materialId]);
  if (items === null) return <p className="text-xs text-slate-500">Yükleniyor…</p>;
  if (items.length === 0) return <p className="text-xs text-slate-500">Derse kayıtlı öğrenci yok.</p>;
  return (
    <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2" data-testid="material-views">
      {items.map((v) => (
        <li key={v.student.id} className="flex items-center gap-1">
          {v.viewedAt ? (
            <Check className="h-3.5 w-3.5 text-emerald-600" />
          ) : (
            <X className="h-3.5 w-3.5 text-slate-300" />
          )}
          <span className={v.viewedAt ? '' : 'text-slate-400'}>{v.student.fullName}</span>
          {v.viewedAt && <span className="text-slate-400">• {fmtDate(v.viewedAt)}</span>}
        </li>
      ))}
    </ul>
  );
}

function MaterialCard({ m, isInstructor, topics, index, count, onChanged, onMove, onViewed }) {
  const [editing, setEditing] = useState(false);
  const [showViews, setShowViews] = useState(false);

  const act = async (fn, okMessage) => {
    try {
      await fn();
      if (okMessage) toast('success', okMessage);
      await onChanged();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  const togglePublish = () => {
    if (!m.isPublished && !window.confirm(`"${m.title}" yayınlansın mı? Öğrenciler görebilir.`)) return;
    act(
      () => services.updateMaterial(m.id, { isPublished: !m.isPublished }),
      m.isPublished ? 'Materyal yayından kaldırıldı.' : 'Materyal yayınlandı.',
    );
  };

  const remove = () => {
    if (!window.confirm(`"${m.title}" silinsin mi? Dosyalarıyla birlikte silinir.`)) return;
    act(() => services.deleteMaterial(m.id), 'Materyal silindi.');
  };

  const download = (f) => {
    services
      .downloadMaterialFile(f.id, f.originalName)
      .then(() => onViewed(m))
      .catch((e) => toast('error', getErrorMessage(e)));
  };

  if (editing) {
    return (
      <li className="py-2">
        <MaterialForm
          initial={m}
          topics={topics}
          onCancel={() => setEditing(false)}
          onRemoveFile={(f) => act(() => services.deleteMaterialFile(m.id, f.id), 'Dosya kaldırıldı.')}
          onSubmit={async (payload, files) => {
            await services.updateMaterial(m.id, payload);
            for (const f of files) await services.uploadMaterialFile(m.id, f);
            toast('success', 'Materyal güncellendi.');
            setEditing(false);
            await onChanged();
          }}
        />
      </li>
    );
  }

  return (
    <li className="rounded-lg border border-slate-200 p-3" data-testid="material-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <BookOpen className="h-4 w-4 shrink-0 text-indigo-500" />
            <h4 className="break-words font-medium">{m.title}</h4>
            {isInstructor && !m.isPublished && (
              <span className="badge bg-slate-200 text-slate-600" data-testid="material-draft">
                Taslak
              </span>
            )}
            {!isInstructor && m.viewedAt && (
              <span className="badge gap-1 bg-emerald-100 text-emerald-700" data-testid="material-viewed">
                <Check className="h-3 w-3" /> Görüldü
              </span>
            )}
          </div>
          {m.publishedAt && m.isPublished && <p className="text-xs text-slate-500">{fmtDate(m.publishedAt)}</p>}
        </div>
        {isInstructor && (
          <div className="flex flex-wrap gap-1">
            <button
              className="btn btn-secondary !px-2 !py-1 text-xs"
              onClick={() => onMove(m, index - 1)}
              disabled={index === 0}
              aria-label="Materyali yukarı taşı"
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button
              className="btn btn-secondary !px-2 !py-1 text-xs"
              onClick={() => onMove(m, index + 1)}
              disabled={index === count - 1}
              aria-label="Materyali aşağı taşı"
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
            <button
              className="btn btn-secondary !px-2 !py-1 text-xs"
              onClick={togglePublish}
              data-testid="material-publish"
              title={m.isPublished ? 'Yayından kaldır' : 'Yayınla'}
            >
              {m.isPublished ? <EyeOff className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />}
              {m.isPublished ? 'Gizle' : 'Yayınla'}
            </button>
            <button
              className="btn btn-secondary !px-2 !py-1 text-xs"
              onClick={() => setEditing(true)}
              aria-label="Materyali düzenle"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              className="btn btn-secondary !px-2 !py-1 text-xs text-red-600"
              onClick={remove}
              aria-label="Materyali sil"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
      {m.description && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{m.description}</p>}
      {(m.links.length > 0 || m.files.length > 0) && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {m.links.map((l) => (
            <li key={l}>
              <a
                href={l}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onViewed(m)}
                className="inline-flex max-w-xs items-center gap-1 truncate rounded-md bg-sky-50 px-2 py-1 text-xs text-sky-700 hover:underline"
                data-testid="material-link"
              >
                <Link2 className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{l}</span>
              </a>
            </li>
          ))}
          {m.files.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                onClick={() => download(f)}
                className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-700 hover:bg-slate-200"
                data-testid="material-file"
              >
                <FileText className="h-3.5 w-3.5" /> {f.originalName}
                <span className="text-slate-400">({fmtSize(f.sizeBytes)})</span>
                <Download className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {isInstructor && m.isPublished && (
        <div className="mt-2">
          <button
            type="button"
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline"
            onClick={() => setShowViews((s) => !s)}
            aria-expanded={showViews}
            data-testid="material-view-count"
          >
            <Eye className="h-3.5 w-3.5" /> {m.viewCount}/{m.studentCount} öğrenci açtı
          </button>
          {showViews && <ViewList materialId={m.id} />}
        </div>
      )}
    </li>
  );
}

/* Konuya bağlı ödevler; eğitmen ödev bağlar/çıkarır */
function TopicAssignments({ topicId, assignments, isInstructor, onLink }) {
  const linked = assignments.filter((a) => (a.topicId ?? null) === topicId);
  const others = assignments.filter((a) => (a.topicId ?? null) !== topicId);
  if (linked.length === 0 && (!isInstructor || topicId === null || others.length === 0)) return null;
  return (
    <div className="space-y-1">
      {linked.length > 0 && (
        <ul className="space-y-1" data-testid="topic-assignments">
          {linked.map((a) => (
            <li key={a.id} className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm">
              <ClipboardList className="h-4 w-4 text-amber-600" />
              {isInstructor ? (
                <span className="font-medium">{a.title}</span>
              ) : (
                <Link to={`/assignments/${a.id}`} className="font-medium text-indigo-700 hover:underline">
                  {a.title}
                </Link>
              )}
              <span className="text-xs text-slate-500">Ödev • Son teslim: {fmtDate(a.effectiveDueAt ?? a.dueAt)}</span>
              {isInstructor && topicId !== null && (
                <button
                  type="button"
                  className="ml-auto text-slate-400 hover:text-red-600"
                  onClick={() => onLink(a, null)}
                  aria-label={`${a.title} ödevini konudan çıkar`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {isInstructor && topicId !== null && others.length > 0 && (
        <select
          className="input !w-auto !py-1 text-xs"
          value=""
          aria-label="Bu konuya ödev bağla"
          onChange={(e) => {
            const a = others.find((x) => String(x.id) === e.target.value);
            if (a) onLink(a, topicId);
          }}
        >
          <option value="">+ Bu konuya ödev bağla…</option>
          {others.map((a) => (
            <option key={a.id} value={a.id}>
              {a.title}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/* Ders sayfasındaki "Materyaller" bölümü: konular (haftalar) altında materyaller ve ödevler. */
export default function CourseMaterials({ courseId, isInstructor, assignments = [], onAssignmentsChange }) {
  const [topics, setTopics] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [composing, setComposing] = useState(null); // null | NO_TOPIC | konu id'si
  const [newTopic, setNewTopic] = useState('');
  const [renaming, setRenaming] = useState(null); // { id, title }
  const sectionRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const [t, m] = await Promise.all([services.getCourseTopics(courseId), services.getCourseMaterials(courseId)]);
      setTopics(t.items);
      setMaterials(m.items);
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  // Bildirimden gelindiyse (/courses/:id#materyaller) bölüme kaydır
  useEffect(() => {
    if (!loading && window.location.hash === '#materyaller')
      sectionRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [loading]);

  const act = async (fn, okMessage) => {
    try {
      await fn();
      if (okMessage) toast('success', okMessage);
      await load();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  const toggle = (key) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const addTopic = async (e) => {
    e.preventDefault();
    if (!newTopic.trim()) return;
    await act(() => services.createTopic(courseId, newTopic.trim()), 'Konu eklendi.');
    setNewTopic('');
  };

  const saveRename = async (e) => {
    e.preventDefault();
    if (!renaming.title.trim()) return;
    await act(() => services.updateTopic(renaming.id, { title: renaming.title.trim() }), 'Konu güncellendi.');
    setRenaming(null);
  };

  const removeTopic = (t) => {
    if (!window.confirm(`"${t.title}" konusu silinsin mi? İçindeki materyaller ve ödevler konusuz kalır.`)) return;
    act(() => services.deleteTopic(t.id), 'Konu silindi.');
  };

  // Öğrenci materyali (bağlantı/dosya) açınca "görüldü" olarak işaretlenir
  const markViewed = (m) => {
    if (isInstructor || m.viewedAt) return;
    services
      .getMaterial(m.id)
      .then(({ material }) => setMaterials((list) => list.map((x) => (x.id === m.id ? material : x))))
      .catch(() => {});
  };

  const linkAssignment = async (a, topicId) => {
    try {
      await services.updateAssignment(a.id, { topicId });
      toast('success', topicId ? 'Ödev konuya bağlandı.' : 'Ödev konudan çıkarıldı.');
      await onAssignmentsChange?.();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  const groups = [
    ...topics.map((t, i) => ({ key: String(t.id), topic: t, index: i })),
    { key: NO_TOPIC, topic: null, index: -1 },
  ];

  const renderGroup = ({ key, topic, index }) => {
    const topicId = topic ? topic.id : null;
    const items = materials.filter((m) => (m.topicId ?? null) === topicId);
    const linkedAssignments = assignments.filter((a) => (a.topicId ?? null) === topicId);
    // Konusuz grup yalnızca içinde materyal varsa ya da materyal eklenirken gösterilir
    if (!topic && items.length === 0 && composing !== NO_TOPIC) return null;
    // Öğrenci boş konuları görmez
    if (topic && !isInstructor && items.length === 0 && linkedAssignments.length === 0) return null;
    const isCollapsed = collapsed.has(key);
    const title = topic ? topic.title : 'Genel';

    return (
      <section key={key} className="rounded-lg border border-slate-200" data-testid="topic-section">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2">
          {renaming && renaming.id === topicId ? (
            <form onSubmit={saveRename} className="flex flex-1 gap-2">
              <input
                className="input !py-1"
                value={renaming.title}
                maxLength={TITLE_MAX}
                onChange={(e) => setRenaming({ ...renaming, title: e.target.value })}
                aria-label="Konu başlığı"
              />
              <button type="submit" className="btn btn-primary !px-2 !py-1 text-xs">
                Kaydet
              </button>
              <button type="button" className="btn btn-secondary !px-2 !py-1 text-xs" onClick={() => setRenaming(null)}>
                Vazgeç
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="flex min-w-0 items-center gap-1 text-left font-semibold"
              onClick={() => toggle(key)}
              aria-expanded={!isCollapsed}
              data-testid="topic-toggle"
            >
              {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              <span className="break-words">{title}</span>
              <span className="ml-1 text-xs font-normal text-slate-500">({items.length})</span>
            </button>
          )}
          {isInstructor && !renaming && (
            <div className="flex flex-wrap gap-1">
              <button
                className="btn btn-secondary !px-2 !py-1 text-xs"
                onClick={() => setComposing(topic ? topic.id : NO_TOPIC)}
                data-testid="add-material"
              >
                <Plus className="h-3.5 w-3.5" /> Materyal
              </button>
              {topic && (
                <>
                  <button
                    className="btn btn-secondary !px-2 !py-1 text-xs"
                    onClick={() => act(() => services.updateTopic(topic.id, { position: index - 1 }))}
                    disabled={index === 0}
                    aria-label="Konuyu yukarı taşı"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    className="btn btn-secondary !px-2 !py-1 text-xs"
                    onClick={() => act(() => services.updateTopic(topic.id, { position: index + 1 }))}
                    disabled={index === topics.length - 1}
                    aria-label="Konuyu aşağı taşı"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    className="btn btn-secondary !px-2 !py-1 text-xs"
                    onClick={() => setRenaming({ id: topic.id, title: topic.title })}
                    aria-label="Konuyu yeniden adlandır"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    className="btn btn-secondary !px-2 !py-1 text-xs text-red-600"
                    onClick={() => removeTopic(topic)}
                    aria-label="Konuyu sil"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        {!isCollapsed && (
          <div className="space-y-2 p-3">
            {isInstructor && composing === (topic ? topic.id : NO_TOPIC) && (
              <MaterialForm
                topics={topics}
                defaultTopicId={topic ? topic.id : null}
                onCancel={() => setComposing(null)}
                onSubmit={async (payload, files) => {
                  const { material } = await services.createMaterial(courseId, payload);
                  for (const f of files) await services.uploadMaterialFile(material.id, f);
                  toast(
                    'success',
                    payload.isPublished
                      ? 'Materyal yayınlandı. Derse kayıtlı öğrencilere bildirim gönderildi.'
                      : 'Materyal taslak olarak kaydedildi.',
                  );
                  setComposing(null);
                  await load();
                }}
              />
            )}
            {items.length === 0 && linkedAssignments.length === 0 && composing !== (topic ? topic.id : NO_TOPIC) && (
              <p className="text-xs text-slate-500">Bu konuda henüz materyal yok.</p>
            )}
            {items.length > 0 && (
              <ul className="space-y-2">
                {items.map((m, i) => (
                  <MaterialCard
                    key={m.id}
                    m={m}
                    index={i}
                    count={items.length}
                    topics={topics}
                    isInstructor={isInstructor}
                    onChanged={load}
                    onViewed={markViewed}
                    onMove={(mat, position) => act(() => services.updateMaterial(mat.id, { position }))}
                  />
                ))}
              </ul>
            )}
            <TopicAssignments
              topicId={topicId}
              assignments={assignments}
              isInstructor={isInstructor}
              onLink={linkAssignment}
            />
          </div>
        )}
      </section>
    );
  };

  const visibleGroups = groups.map(renderGroup).filter(Boolean);

  return (
    <div id="materyaller" ref={sectionRef} className="card space-y-4" data-testid="course-materials">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <BookOpen className="h-5 w-5" /> Materyaller
        </h2>
        {isInstructor && (
          <form onSubmit={addTopic} className="flex gap-2">
            <input
              className="input !py-1.5"
              value={newTopic}
              maxLength={TITLE_MAX}
              onChange={(e) => setNewTopic(e.target.value)}
              placeholder="Ör. 1. Hafta: Giriş"
              aria-label="Yeni konu başlığı"
            />
            <button type="submit" className="btn btn-secondary whitespace-nowrap" disabled={!newTopic.trim()}>
              <FolderPlus className="h-4 w-4" /> Konu Ekle
            </button>
          </form>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {loading ? (
        <p className="py-4 text-center text-sm text-slate-500">Materyaller yükleniyor…</p>
      ) : visibleGroups.length === 0 ? (
        !error && (
          <div className="py-6 text-center text-sm text-slate-500">
            <p>Bu derste henüz materyal yok.</p>
            {isInstructor && (
              <button className="btn btn-secondary mt-2" onClick={() => setComposing(NO_TOPIC)}>
                <Plus className="h-4 w-4" /> Materyal Ekle
              </button>
            )}
          </div>
        )
      ) : (
        <div className="space-y-3">{visibleGroups}</div>
      )}
    </div>
  );
}
