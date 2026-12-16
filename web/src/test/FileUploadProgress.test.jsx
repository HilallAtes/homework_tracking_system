import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import FileUploadProgress, { uploadErrorMessage, validateFile } from '../components/FileUploadProgress';

const MB = 1024 * 1024;
const file = (name, size) => {
  const f = new File(['x'], name);
  Object.defineProperty(f, 'size', { value: size });
  return f;
};
const apiError = (status, code) => ({ response: { status, data: { error: { code, message: 'sunucu mesajı' } } } });
const pick = (f) => fireEvent.change(screen.getByTestId('upload-input'), { target: { files: [f] } });

describe('FileUploadProgress', () => {
  test('izinsiz uzantıyı yüklemeden reddeder', () => {
    expect(validateFile(file('odev.exe', 10), ['pdf', 'docx'], 10 * MB)).toMatch(/kabul edilmiyor/);
    expect(validateFile(file('odev.PDF', 10), ['pdf'], 10 * MB)).toBeNull();
  });

  test('boyut sınırını aşan dosyayı reddeder', () => {
    expect(validateFile(file('odev.pdf', 11 * MB), ['pdf'], 10 * MB)).toMatch(/En fazla 10 MB/);
  });

  test('413, 415, 403 ve DEADLINE_PASSED için anlaşılır mesaj verir', () => {
    const opts = { allowedExtensions: ['pdf'], maxSizeBytes: 5 * MB };
    expect(uploadErrorMessage(apiError(413, 'FILE_TOO_LARGE'), opts)).toMatch(/413.*5 MB/);
    expect(uploadErrorMessage(apiError(415, 'UNSUPPORTED_FILE_TYPE'), opts)).toMatch(/415.*\.pdf/);
    expect(uploadErrorMessage(apiError(403, 'FORBIDDEN'), opts)).toMatch(/yetkiniz yok \(403\)/);
    expect(uploadErrorMessage(apiError(403, 'DEADLINE_PASSED'), opts)).toMatch(/Teslim süresi doldu/);
  });

  test('kilitliyken alan ve buton kapalıdır', () => {
    render(<FileUploadProgress disabled disabledMessage="Teslim Süresi Doldu" onUpload={vi.fn()} />);
    expect(screen.getByText('Teslim Süresi Doldu')).toBeInTheDocument();
    expect(screen.getByTestId('upload-input')).toBeDisabled();
    expect(screen.getByTestId('upload-submit')).toBeDisabled();
  });

  test('başarılı yüklemede ilerleme %100 ve başarı mesajı gösterir', async () => {
    const onUpload = vi.fn(async (_f, { onProgress }) => {
      onProgress(50);
      return { submission: { id: 1 } };
    });
    const onSuccess = vi.fn();
    render(<FileUploadProgress allowedExtensions={['pdf']} onUpload={onUpload} onSuccess={onSuccess} />);
    pick(file('odev.pdf', 1000));
    fireEvent.click(screen.getByTestId('upload-submit'));
    await screen.findByTestId('upload-success');
    expect(screen.getByTestId('upload-progress-text')).toHaveTextContent('%100');
    expect(onSuccess).toHaveBeenCalledWith({ submission: { id: 1 } });
  });

  test('yükleme iptal edilebilir', async () => {
    const onUpload = vi.fn(
      (_f, { signal }) =>
        new Promise((_res, rej) =>
          signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { code: 'ERR_CANCELED' }))),
        ),
    );
    render(<FileUploadProgress allowedExtensions={['pdf']} onUpload={onUpload} />);
    pick(file('odev.pdf', 1000));
    fireEvent.click(screen.getByTestId('upload-submit'));
    fireEvent.click(await screen.findByTestId('upload-cancel'));
    expect(await screen.findByTestId('upload-error')).toHaveTextContent('iptal edildi');
  });

  test('sunucu DEADLINE_PASSED dönerse onDeadlinePassed çağrılır', async () => {
    const onDeadlinePassed = vi.fn();
    render(
      <FileUploadProgress
        allowedExtensions={['pdf']}
        onUpload={() => Promise.reject(apiError(403, 'DEADLINE_PASSED'))}
        onDeadlinePassed={onDeadlinePassed}
      />,
    );
    pick(file('odev.pdf', 1000));
    fireEvent.click(screen.getByTestId('upload-submit'));
    await waitFor(() => expect(onDeadlinePassed).toHaveBeenCalled());
    expect(screen.getByTestId('upload-error')).toHaveTextContent('Teslim süresi doldu');
  });
});
