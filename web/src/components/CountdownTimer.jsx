import { useEffect, useRef, useState } from 'react';
import { Clock, Lock, TimerReset } from 'lucide-react';

const pad = (n) => String(n).padStart(2, '0');
const fmt = (ms) => new Date(ms).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });

/**
 * deadline       : ödevin genel son teslim tarihi (ISO)
 * extensionUntil : bu öğrenciye özel ek süre (ISO | null)
 * serverOffset   : GET /api/time "now" − istemci saati (ms); sayaç sunucu saatine göre işler
 * onStatusChange : (expired:boolean) => void — süre bitince true döner (yükleme kilidi için)
 */
export default function CountdownTimer({
  deadline,
  extensionUntil = null,
  serverOffset = 0,
  onStatusChange,
  extensionLabel = 'Eğitmeniniz size ek süre tanımladı.',
}) {
  const deadlineMs = new Date(deadline).getTime();
  const extMs = extensionUntil ? new Date(extensionUntil).getTime() : 0;
  const targetMs = Math.max(deadlineMs, extMs);

  const [now, setNow] = useState(() => Date.now() + serverOffset);

  useEffect(() => {
    setNow(Date.now() + serverOffset);
    const t = setInterval(() => setNow(Date.now() + serverOffset), 1000);
    return () => clearInterval(t);
  }, [serverOffset]);

  const remaining = targetMs - now;
  const expired = remaining <= 0;
  const extensionInUse = extMs > deadlineMs && now > deadlineMs && !expired;

  const callbackRef = useRef(onStatusChange);
  callbackRef.current = onStatusChange;
  useEffect(() => {
    callbackRef.current?.(expired);
  }, [expired]);

  if (expired) {
    return (
      <div
        className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-700"
        data-testid="countdown-expired"
      >
        <Lock className="mt-0.5 h-5 w-5 shrink-0" />
        <div>
          <p className="font-semibold">Teslim Süresi Doldu</p>
          <p className="text-sm">Son teslim: {fmt(targetMs)}. Yeni dosya yüklenemez.</p>
        </div>
      </div>
    );
  }

  const total = Math.floor(remaining / 1000);
  const parts = [
    { label: 'Gün', value: Math.floor(total / 86400) },
    { label: 'Saat', value: Math.floor((total % 86400) / 3600) },
    { label: 'Dakika', value: Math.floor((total % 3600) / 60) },
    { label: 'Saniye', value: total % 60 },
  ];

  const tone =
    remaining < 3600e3
      ? 'border-red-200 bg-red-50 text-red-700'
      : remaining < 24 * 3600e3
        ? 'border-amber-200 bg-amber-50 text-amber-700'
        : 'border-emerald-200 bg-emerald-50 text-emerald-700';

  return (
    <div className={`rounded-xl border p-4 ${tone}`} data-testid="countdown">
      <div className="mb-3 flex items-center gap-2 text-sm font-medium">
        <Clock className="h-4 w-4" />
        Kalan süre — son teslim: {fmt(targetMs)}
      </div>
      <div className="grid grid-cols-4 gap-2 text-center">
        {parts.map((p) => (
          <div key={p.label} className="rounded-lg bg-white/70 py-2">
            <div className="text-xl font-bold tabular-nums sm:text-2xl">{pad(p.value)}</div>
            <div className="text-[10px] uppercase tracking-wide opacity-80 sm:text-xs">{p.label}</div>
          </div>
        ))}
      </div>
      {extensionInUse && (
        <p className="mt-3 flex items-center gap-2 text-sm">
          <TimerReset className="h-4 w-4" />
          {extensionLabel}
        </p>
      )}
    </div>
  );
}
