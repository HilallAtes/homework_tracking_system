import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileUp, Loader2, Lock, Upload, X } from 'lucide-react';
import { getErrorCode, getErrorMessage } from '../api/client';
import { bytesToMB, fmtSize } from '../lib/format';

/**
 * Sürükle-bırak dosya yükleme alanı (#15).
 * allowedExtensions : ['pdf', 'zip'] — sunucudaki gibi noktasız
 * maxSizeBytes      : ödevin dosya boyutu sınırı
 * disabled          : true ise alan ve buton kilitlenir (süre doldu)
 * onUpload          : (file, { onProgress, signal }) => Promise
 * onSuccess         : yükleme başarılı olunca çağrılır (yanıt ile)
 * onDeadlinePassed  : sunucu 403 DEADLINE_PASSED dönerse çağrılır
 */
export function validateFile(file, allowedExtensions, maxSizeBytes) {
  const dot = file.name.lastIndexOf('.');
  const ext = dot >= 0 ? file.name.slice(dot + 1).toLowerCase() : '';
  const allowed = allowedExtensions.map((e) => e.toLowerCase().replace(/^\./, ''));
  if (!allowed.includes(ext)) {
    return `"${ext ? `.${ext}` : 'uzantısız'}" dosya türü kabul edilmiyor. İzin verilen: ${allowed.map((e) => `.${e}`).join(', ')}`;
  }
  if (file.size === 0) return 'Dosya boş görünüyor.';
  if (file.size > maxSizeBytes) {
    return `Dosya boyutu (${fmtSize(file.size)}) sınırı aşıyor. En fazla ${bytesToMB(maxSizeBytes)} MB yükleyebilirsiniz.`;
  }
  return null;
}

// Sunucu hata kodu → kullanıcıya gösterilecek metin (docs/api.md "Dosya yükleme hata kodları")
export function uploadErrorMessage(err, { allowedExtensions, maxSizeBytes }) {
  const status = err?.response?.status;
  const code = getErrorCode(err);
  const allowed = allowedExtensions.map((e) => `.${e.replace(/^\./, '')}`).join(', ');
  if (code === 'DEADLINE_PASSED') return 'Teslim süresi doldu (403). Bu ödeve artık dosya yüklenemez.';
  if (status === 403) return 'Bu ödeve teslim yapma yetkiniz yok (403). Derse kayıtlı olduğunuzdan emin olun.';
  if (status === 413)
    return `Sunucu dosyayı reddetti: boyut sınırı aşıldı (413). En fazla ${bytesToMB(maxSizeBytes)} MB yükleyebilirsiniz.`;
  if (status === 415)
    return `Sunucu dosya türünü kabul etmedi (415). İzin verilen formatlar: ${allowed}. Dosyanın içeriği uzantısıyla uyuşmalı.`;
  return getErrorMessage(err, 'Dosya yüklenemedi.');
}

export default function FileUploadProgress({
  allowedExtensions = ['pdf'],
  maxSizeBytes = 10 * 1024 * 1024,
  disabled = false,
  disabledMessage = 'Dosya yükleme kapalı.',
  onUpload,
  onSuccess,
  onDeadlinePassed,
}) {
  const inputRef = useRef(null);
  const abortRef = useRef(null);
  const [file, setFile] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('idle'); // idle | uploading | success | error | canceled
  const [error, setError] = useState('');

  const uploading = status === 'uploading';
  const allowedLabel = allowedExtensions.map((e) => `.${e.replace(/^\./, '')}`).join(', ');

  const pick = (f) => {
    if (!f || disabled || uploading) return;
    setStatus('idle');
    setProgress(0);
    const err = validateFile(f, allowedExtensions, maxSizeBytes);
    if (err) {
      setFile(null);
      setError(err);
      return;
    }
    setError('');
    setFile(f);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    pick(e.dataTransfer.files?.[0]);
  };

  const upload = async () => {
    if (!file || disabled || uploading) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus('uploading');
    setProgress(0);
    setError('');
    try {
      const result = await onUpload(file, { onProgress: (p) => setProgress(p), signal: controller.signal });
      setProgress(100);
      setStatus('success');
      setFile(null);
      if (inputRef.current) inputRef.current.value = '';
      onSuccess?.(result);
    } catch (err) {
      if (controller.signal.aborted || err?.code === 'ERR_CANCELED') {
        setStatus('canceled');
        setProgress(0);
        setError('Yükleme iptal edildi. Dosya gönderilmedi.');
        return;
      }
      if (getErrorCode(err) === 'DEADLINE_PASSED') onDeadlinePassed?.();
      setError(uploadErrorMessage(err, { allowedExtensions, maxSizeBytes }));
      setStatus('error');
    } finally {
      abortRef.current = null;
    }
  };

  const cancel = () => abortRef.current?.abort();

  const clearFile = () => {
    setFile(null);
    setError('');
    setStatus('idle');
    setProgress(0);
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="space-y-3" data-testid="upload">
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        data-testid="upload-dropzone"
        onClick={() => !disabled && !uploading && inputRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !disabled && !uploading) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled && !uploading) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition ${
          disabled
            ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400'
            : dragOver
              ? 'cursor-pointer border-indigo-500 bg-indigo-50 text-indigo-700'
              : 'cursor-pointer border-slate-300 bg-white text-slate-600 hover:border-indigo-400 hover:bg-indigo-50/40'
        }`}
      >
        {disabled ? <Lock className="mb-2 h-8 w-8" /> : <FileUp className="mb-2 h-8 w-8" />}
        <p className="text-sm font-medium">
          {disabled ? disabledMessage : 'Dosyayı buraya sürükleyin veya seçmek için tıklayın'}
        </p>
        <p className="mt-1 text-xs">
          İzin verilen: {allowedLabel} • Maksimum {bytesToMB(maxSizeBytes)} MB
        </p>
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          data-testid="upload-input"
          accept={allowedExtensions.map((e) => `.${e.replace(/^\./, '')}`).join(',')}
          disabled={disabled || uploading}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = ''; // aynı dosya tekrar seçilebilsin
          }}
        />
      </div>

      {file && (
        <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
          <div className="min-w-0">
            <p className="truncate font-medium" data-testid="upload-file-name">
              {file.name}
            </p>
            <p className="text-xs text-slate-500">{fmtSize(file.size)}</p>
          </div>
          {!uploading && (
            <button
              type="button"
              onClick={clearFile}
              className="rounded p-1 text-slate-500 hover:bg-slate-200"
              aria-label="Dosyayı kaldır"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {(uploading || status === 'success') && (
        <div>
          <div className="mb-1 flex justify-between text-xs font-medium text-slate-600">
            <span>{uploading ? 'Yükleniyor...' : 'Tamamlandı'}</span>
            <span data-testid="upload-progress-text">%{progress}</span>
          </div>
          <div
            className="h-2.5 overflow-hidden rounded-full bg-slate-200"
            role="progressbar"
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className={`h-full rounded-full transition-all duration-200 ${status === 'success' ? 'bg-emerald-500' : 'bg-indigo-600'}`}
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          data-testid="upload-error"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {status === 'success' && (
        <div
          data-testid="upload-success"
          className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700"
        >
          <CheckCircle2 className="h-4 w-4" />
          Ödeviniz başarıyla teslim edildi.
        </div>
      )}

      {uploading ? (
        <button type="button" onClick={cancel} className="btn btn-secondary w-full" data-testid="upload-cancel">
          <Loader2 className="h-4 w-4 animate-spin" /> Yüklemeyi İptal Et
        </button>
      ) : (
        <button
          type="button"
          onClick={upload}
          disabled={disabled || !file}
          className="btn btn-primary w-full"
          data-testid="upload-submit"
        >
          <Upload className="h-4 w-4" />
          Ödevi Teslim Et
        </button>
      )}
    </div>
  );
}
