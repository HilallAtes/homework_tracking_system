import { useEffect, useState } from 'react';
import { Copy, Download, ExternalLink, Link2, RefreshCw, Trash2 } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import { fmtDate } from '../lib/format';

// API ile aynı kökten sunuluyorsak (varsayılan: /api) bağlantı tarayıcının adresinden kurulur;
// ayrı bir API adresi tanımlıysa sunucunun APP_URL'den ürettiği bağlantı kullanılır.
export function feedLinkFrom(res) {
  if (import.meta.env.VITE_API_URL) return res.url;
  return `${window.location.origin}${res.path}`;
}

/* "Takvime abone ol": gizli .ics bağlantısı (Google Takvim, Outlook, Apple Takvim) ve tek seferlik indirme */
export default function CalendarFeedCard() {
  const [status, setStatus] = useState(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    services
      .getCalendarFeedToken()
      .then(setStatus)
      .catch(() => setStatus({ active: false }));
  }, []);

  const rotate = async () => {
    if (
      status?.active &&
      !window.confirm('Yeni bağlantı oluşturulursa eski bağlantı çalışmayı bırakır. Devam edilsin mi?')
    )
      return;
    setBusy(true);
    try {
      const res = await services.rotateCalendarFeedToken();
      setLink(feedLinkFrom(res));
      setStatus({ active: true, createdAt: res.createdAt, lastUsedAt: null });
      toast('success', 'Abonelik bağlantısı oluşturuldu.');
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (!window.confirm('Abonelik kapatılsın mı? Bağlantıyı kullanan takvimler güncellenmeyi bırakır.')) return;
    setBusy(true);
    try {
      await services.revokeCalendarFeedToken();
      setLink('');
      setStatus({ active: false, createdAt: null, lastUsedAt: null });
      toast('success', 'Takvim aboneliği kapatıldı.');
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast('success', 'Bağlantı kopyalandı.');
    } catch {
      document.getElementById('calendar-feed-url')?.select();
      toast('error', 'Kopyalanamadı; bağlantıyı seçip elle kopyalayın.');
    }
  };

  const download = async () => {
    try {
      await services.downloadCalendar();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  return (
    <section className="card space-y-3" data-testid="calendar-feed">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <Link2 className="h-5 w-5 text-indigo-600" /> Takvime abone ol
          </h2>
          <p className="text-sm text-slate-500">
            Teslim tarihleri Google Takvim, Outlook ya da Apple Takvim&apos;de otomatik güncellenir. Bağlantı size
            özeldir; paylaşmayın.
          </p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={download} data-testid="calendar-download">
          <Download className="h-4 w-4" /> .ics indir
        </button>
      </div>

      {link ? (
        <div className="space-y-2">
          <div className="flex gap-2">
            <input
              id="calendar-feed-url"
              className="input font-mono text-xs"
              readOnly
              value={link}
              onFocus={(e) => e.target.select()}
              data-testid="calendar-feed-url"
            />
            <button type="button" className="btn btn-primary shrink-0" onClick={copy} data-testid="calendar-feed-copy">
              <Copy className="h-4 w-4" /> Kopyala
            </button>
          </div>
          <p className="text-xs text-slate-500">
            Bu bağlantı güvenlik nedeniyle yalnızca şimdi gösterilir. Takviminizde &quot;URL ile abone ol / İnternetten
            takvim ekle&quot; seçeneğine yapıştırın.{' '}
            <a
              className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
              href={link.replace(/^https?:/, 'webcal:')}
            >
              Takvim uygulamasında aç <ExternalLink className="h-3 w-3" />
            </a>
          </p>
        </div>
      ) : status?.active ? (
        <p className="text-sm text-slate-600" data-testid="calendar-feed-active">
          Abonelik bağlantınız etkin (oluşturma: {fmtDate(status.createdAt)}
          {status.lastUsedAt ? `, son kullanım: ${fmtDate(status.lastUsedAt)}` : ''}). Bağlantı yalnızca
          oluşturulduğunda gösterilir; yeniden görmek için yeni bağlantı oluşturun.
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={`btn ${status?.active ? 'btn-secondary' : 'btn-primary'}`}
          onClick={rotate}
          disabled={busy || status === null}
          data-testid="calendar-feed-rotate"
        >
          <RefreshCw className="h-4 w-4" /> {status?.active ? 'Yeni bağlantı oluştur' : 'Abonelik bağlantısı oluştur'}
        </button>
        {status?.active && (
          <button
            type="button"
            className="btn btn-secondary text-red-600"
            onClick={revoke}
            disabled={busy}
            data-testid="calendar-feed-revoke"
          >
            <Trash2 className="h-4 w-4" /> Aboneliği kapat
          </button>
        )}
      </div>
    </section>
  );
}
