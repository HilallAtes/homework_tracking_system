import { useCallback, useEffect, useRef, useState } from 'react';
import { Megaphone, MessageSquare, Pencil, Pin, PinOff, Send, Trash2 } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import { fmtDate } from '../lib/format';

const TITLE_MAX = 200;
const BODY_MAX = 10000;
const COMMENT_MAX = 2000;

/* Duyuru yazma/düzenleme formu (yalnızca eğitmen) */
function AnnouncementForm({ initial, submitLabel, onSubmit, onCancel }) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [isPinned, setIsPinned] = useState(initial?.isPinned ?? false);
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!title.trim() || !body.trim()) {
      toast('error', 'Başlık ve duyuru metni boş olamaz.');
      return;
    }
    setSaving(true);
    try {
      await onSubmit({ title: title.trim(), body: body.trim(), isPinned });
      if (!initial) {
        setTitle('');
        setBody('');
        setIsPinned(false);
      }
    } catch (err) {
      toast('error', getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg bg-slate-50 p-3" data-testid="announcement-form">
      <div>
        <label className="label" htmlFor={`ann-title-${initial?.id ?? 'new'}`}>
          Başlık
        </label>
        <input
          id={`ann-title-${initial?.id ?? 'new'}`}
          className="input"
          value={title}
          maxLength={TITLE_MAX}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Ör. Vize tarihi değişti"
        />
      </div>
      <div>
        <label className="label" htmlFor={`ann-body-${initial?.id ?? 'new'}`}>
          Duyuru
        </label>
        <textarea
          id={`ann-body-${initial?.id ?? 'new'}`}
          className="input min-h-[96px]"
          value={body}
          maxLength={BODY_MAX}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Öğrencilere iletmek istediğiniz mesaj"
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={isPinned} onChange={(e) => setIsPinned(e.target.checked)} />
          Başa sabitle
        </label>
        <div className="flex gap-2">
          {onCancel && (
            <button type="button" className="btn btn-secondary" onClick={onCancel}>
              Vazgeç
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={saving} data-testid="announcement-submit">
            <Send className="h-4 w-4" /> {submitLabel}
          </button>
        </div>
      </div>
    </form>
  );
}

/* Bir duyurunun yorumları: açılınca yüklenir */
function Comments({ announcement, isInstructor, userId, onCountChange }) {
  const [items, setItems] = useState(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      const { items: list } = await services.getAnnouncementComments(announcement.id);
      setItems(list);
      onCountChange(list.length);
    } catch (e) {
      toast('error', getErrorMessage(e));
      setItems([]);
    }
  }, [announcement.id, onCountChange]);

  useEffect(() => {
    load();
  }, [load]);

  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setSending(true);
    try {
      await services.addAnnouncementComment(announcement.id, text.trim());
      setText('');
      await load();
    } catch (err) {
      toast('error', getErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const remove = async (c) => {
    if (!window.confirm('Yorum silinsin mi?')) return;
    try {
      await services.deleteAnnouncementComment(announcement.id, c.id);
      await load();
    } catch (err) {
      toast('error', getErrorMessage(err));
    }
  };

  return (
    <div className="mt-3 space-y-2 border-t border-slate-100 pt-3" data-testid="announcement-comments">
      {items === null ? (
        <p className="text-xs text-slate-500">Yorumlar yükleniyor…</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-slate-500">Henüz yorum yok.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((c) => (
            <li key={c.id} className="rounded-lg bg-slate-50 px-3 py-2 text-sm" data-testid="announcement-comment">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs text-slate-500">
                  <span className="font-medium text-slate-700">{c.author.fullName}</span>
                  {c.author.role === 'instructor' && ' (Eğitmen)'} • {fmtDate(c.createdAt)}
                </p>
                {(isInstructor || c.author.id === userId) && (
                  <button
                    type="button"
                    className="text-slate-400 hover:text-red-600"
                    onClick={() => remove(c)}
                    aria-label="Yorumu sil"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="whitespace-pre-wrap break-words">{c.body}</p>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={send} className="flex gap-2">
        <input
          className="input"
          value={text}
          maxLength={COMMENT_MAX}
          onChange={(e) => setText(e.target.value)}
          placeholder="Yorum yaz…"
          aria-label="Yorum yaz"
        />
        <button
          type="submit"
          className="btn btn-secondary"
          disabled={sending || !text.trim()}
          aria-label="Yorumu gönder"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}

function AnnouncementItem({ a, isInstructor, userId, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(a.commentCount);

  useEffect(() => setCount(a.commentCount), [a.commentCount]);

  const update = async (payload, okMessage) => {
    await services.updateAnnouncement(a.id, payload);
    toast('success', okMessage);
    await onChanged();
  };

  const togglePin = () =>
    update({ isPinned: !a.isPinned }, a.isPinned ? 'Sabitleme kaldırıldı.' : 'Duyuru başa sabitlendi.').catch((e) =>
      toast('error', getErrorMessage(e)),
    );

  const remove = async () => {
    if (!window.confirm(`"${a.title}" duyurusu silinsin mi? Yorumlarıyla birlikte silinir.`)) return;
    try {
      await services.deleteAnnouncement(a.id);
      toast('success', 'Duyuru silindi.');
      await onChanged();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  if (editing) {
    return (
      <li className="py-3">
        <AnnouncementForm
          initial={a}
          submitLabel="Kaydet"
          onCancel={() => setEditing(false)}
          onSubmit={async (payload) => {
            await update(payload, 'Duyuru güncellendi.');
            setEditing(false);
          }}
        />
      </li>
    );
  }

  return (
    <li className="py-4" data-testid="announcement-item">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {a.isPinned && (
              <span className="badge gap-1 bg-amber-100 text-amber-800" data-testid="announcement-pinned">
                <Pin className="h-3 w-3" /> Sabitlendi
              </span>
            )}
            <h3 className="break-words font-semibold">{a.title}</h3>
          </div>
          <p className="text-xs text-slate-500">
            {a.author.fullName} • {fmtDate(a.createdAt)}
            {a.updatedAt !== a.createdAt && ' • düzenlendi'}
          </p>
        </div>
        {isInstructor && (
          <div className="flex gap-1">
            <button
              className="btn btn-secondary !px-2 !py-1 text-xs"
              onClick={togglePin}
              aria-label={a.isPinned ? 'Sabitlemeyi kaldır' : 'Başa sabitle'}
              title={a.isPinned ? 'Sabitlemeyi kaldır' : 'Başa sabitle'}
            >
              {a.isPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
            </button>
            <button
              className="btn btn-secondary !px-2 !py-1 text-xs"
              onClick={() => setEditing(true)}
              aria-label="Duyuruyu düzenle"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              className="btn btn-secondary !px-2 !py-1 text-xs text-red-600"
              onClick={remove}
              aria-label="Duyuruyu sil"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{a.body}</p>
      <button
        type="button"
        className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        data-testid="toggle-comments"
      >
        <MessageSquare className="h-3.5 w-3.5" /> Yorumlar ({count})
      </button>
      {open && <Comments announcement={a} isInstructor={isInstructor} userId={userId} onCountChange={setCount} />}
    </li>
  );
}

/* Ders sayfasındaki "Duyurular" bölümü: eğitmen paylaşır, kayıtlı öğrenciler okur ve yorum yazar. */
export default function CourseAnnouncements({ courseId, isInstructor, userId }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [composing, setComposing] = useState(false);
  const sectionRef = useRef(null);

  const load = useCallback(async () => {
    try {
      setItems((await services.getCourseAnnouncements(courseId)).items);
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

  // Bildirimden gelindiyse (/courses/:id#duyurular) bölüme kaydır
  useEffect(() => {
    if (!loading && window.location.hash === '#duyurular') sectionRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [loading]);

  return (
    <div id="duyurular" ref={sectionRef} className="card space-y-4" data-testid="course-announcements">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Megaphone className="h-5 w-5" /> Duyurular
        </h2>
        {isInstructor && !composing && (
          <button className="btn btn-primary" onClick={() => setComposing(true)} data-testid="new-announcement">
            <Megaphone className="h-4 w-4" /> Duyuru Yap
          </button>
        )}
      </div>

      {isInstructor && composing && (
        <AnnouncementForm
          submitLabel="Paylaş"
          onCancel={() => setComposing(false)}
          onSubmit={async (payload) => {
            await services.createAnnouncement(courseId, payload);
            toast('success', 'Duyuru paylaşıldı. Derse kayıtlı öğrencilere bildirim gönderildi.');
            setComposing(false);
            await load();
          }}
        />
      )}

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {loading ? (
        <p className="py-4 text-center text-sm text-slate-500">Duyurular yükleniyor…</p>
      ) : items.length === 0 ? (
        !error && <p className="py-6 text-center text-sm text-slate-500">Bu derste henüz duyuru yok.</p>
      ) : (
        <ul className="divide-y divide-slate-100" data-testid="announcement-list">
          {items.map((a) => (
            <AnnouncementItem key={a.id} a={a} isInstructor={isInstructor} userId={userId} onChanged={load} />
          ))}
        </ul>
      )}
    </div>
  );
}
