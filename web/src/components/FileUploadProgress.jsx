import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileUp, Loader2, Lock, Upload, X } from 'lucide-react';
import { getErrorMessage } from '../api/client';

const formatSize = (b) =>
  b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(2)} MB`;

/**
 * allowedExtensions : ['.pdf', '.zip']
 * maxSizeMB         : number
 * disabled          : true ise alan ve buton kilitlenir
 * onUpload          : (file, onProgress:(percent)=>void) => Promise
 * onSuccess         : yükleme başarılı olunca çağrılır
 */
export default function FileUploadProgress({
  allowedExtensions = ['.pdf', '.zip', '.docx'],
  maxSizeMB = 10,
  disabled = false,
  disabledMessage = 'Dosya yükleme kapalı.',
  onUpload,
  onSuccess,
}) {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('idle'); // idle | uploading | success | error
  const [error, setError] = useState('');

  const uploading = status === 'uploading';
  const allowedLabel = allowedExtensions.join(', ');

  // İstemci tarafı uzantı + boyut kontrolü (yüklemeden önce)
  const validate = (f) => {
    const dot = f.name.lastIndexOf('.');
    const ext = dot >= 0 ? f.name.slice(dot).toLowerCase() : '';
    if (!allowedExtensions.map((e) => e.toLowerCase()).includes(ext)) {
      return `"${ext || 'uzantısız'}" dosya türü kabul edilmiyor. İzin verilen formatlar: ${allowedLabel}`;
    }
    if (f.size === 0) return 'Dosya boş görünüyor.';
    if (f.size > maxSizeMB * 1024 * 1024) {
      return `Dosya boyutu (${formatSize(f.size)}) sınırı aşıyor. En fazla ${maxSizeMB} MB yükleyebilirsiniz.`;
    }
    return null;
  };

  const pick = (f) => {
    if (!f || disabled || uploading) return;
    setStatus('idle');
    setProgress(0);
    const err = validate(f);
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
    setStatus('uploading');
    setProgress(0);
    setError('');
    try {
      await onUpload(file, (p) => setProgress(p));
      setProgress(100);
      setStatus('success');
      setFile(null);
      if (inputRef.current) inputRef.current.value = '';
      onSuccess?.();
    } catch (err) {
      const code = err?.response?.status;
      let message;
      if (code === 413) {
        message = `Sunucu dosyayı reddetti: boyut sınırı aşıldı (413). En fazla ${maxSizeMB} MB yükleyebilirsiniz.`;
      } else if (code === 415) {
        message = `Sunucu dosya türünü kabul etmedi (415). İzin verilen formatlar: ${allowedLabel}`;
      } else {
        message = getErrorMessage(err, 'Dosya yüklenemedi.');
      }
      setError(message);
      setStatus('error');
    }
  };

  const clearFile = () => {
    setFile(null);
    setError('');
    setStatus('idle');
    setProgress(0);
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="space-y-3">
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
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
          İzin verilen: {allowedLabel} • Maksimum {maxSizeMB} MB
        </p>
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          accept={allowedExtensions.join(',')}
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
            <p className="truncate font-medium">{file.name}</p>
            <p className="text-xs text-slate-500">{formatSize(file.size)}</p>
          </div>
          {!uploading && (
            <button type="button" onClick={clearFile} className="rounded p-1 text-slate-500 hover:bg-slate-200" aria-label="Dosyayı kaldır">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {(uploading || status === 'success') && (
        <div>
          <div className="mb-1 flex justify-between text-xs font-medium text-slate-600">
            <span>{uploading ? 'Yükleniyor...' : 'Tamamlandı'}</span>
            <span>%{progress}</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-slate-200">
            <div
              className={`h-full rounded-full transition-all duration-200 ${
                status === 'success' ? 'bg-emerald-500' : 'bg-indigo-600'
              }`}
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {status === 'success' && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          <CheckCircle2 className="h-4 w-4" />
          Ödeviniz başarıyla teslim edildi.
        </div>
      )}

      <button
        type="button"
        onClick={upload}
        disabled={disabled || uploading || !file}
        className="btn btn-primary w-full"
      >
        {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
        {uploading ? 'Yükleniyor...' : 'Ödevi Teslim Et'}
      </button>
    </div>
  );
}