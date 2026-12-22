import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AssignmentForm, { toPayload } from '../components/AssignmentForm';
import DuplicateAssignmentModal from '../components/DuplicateAssignmentModal';
import { toLocalInput } from '../lib/format';

const HOUR = 3600e3;
const DAY = 24 * HOUR;

const base = {
  title: 'Ödev',
  description: '',
  dueAt: toLocalInput(Date.now() + 7 * DAY),
  weight: 20,
  maxPoints: 100,
  allowedExtensions: ['pdf'],
  maxSizeMB: 10,
  latePolicy: 'closed',
  lateWindowHours: 24,
  latePenaltyPercent: 10,
  missingCountsAsZero: true,
};

describe('AssignmentForm — yayın zamanı', () => {
  test('toPayload: taslakta işaretliyse ISO zaman, değilse null; yayındaysa alan gönderilmez', () => {
    const at = toLocalInput(Date.now() + DAY);
    expect(
      toPayload({ ...base, isPublished: false, scheduleEnabled: true, scheduledPublishAt: at }).scheduledPublishAt,
    ).toBe(new Date(at).toISOString());
    expect(toPayload({ ...base, isPublished: false, scheduleEnabled: false, scheduledPublishAt: at })).toHaveProperty(
      'scheduledPublishAt',
      null,
    );
    expect(
      toPayload({ ...base, isPublished: true, scheduleEnabled: false, scheduledPublishAt: at }),
    ).not.toHaveProperty('scheduledPublishAt');
  });

  test('zamanlama seçilince yayın zamanı gönderilir', async () => {
    const onSubmit = vi.fn().mockResolvedValue();
    render(<AssignmentForm onSubmit={onSubmit} onCancel={() => {}} />);
    fireEvent.change(screen.getByTestId('assignment-title-input'), { target: { value: 'Ödev 5' } });
    expect(screen.queryByTestId('assignment-schedule-input')).toBeNull();
    fireEvent.click(screen.getByTestId('assignment-schedule-toggle'));
    const at = toLocalInput(Date.now() + 2 * DAY);
    fireEvent.change(screen.getByTestId('assignment-schedule-input'), { target: { value: at } });
    fireEvent.click(screen.getByTestId('assignment-submit'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      title: 'Ödev 5',
      scheduledPublishAt: new Date(at).toISOString(),
    });
  });

  test('teslim tarihinden sonraki yayın zamanında istek atmaz', () => {
    const onSubmit = vi.fn();
    render(<AssignmentForm onSubmit={onSubmit} onCancel={() => {}} />);
    fireEvent.change(screen.getByTestId('assignment-title-input'), { target: { value: 'Ödev' } });
    fireEvent.click(screen.getByTestId('assignment-schedule-toggle'));
    fireEvent.change(screen.getByTestId('assignment-schedule-input'), {
      target: { value: toLocalInput(Date.now() + 30 * DAY) },
    });
    fireEvent.click(screen.getByTestId('assignment-submit'));
    expect(screen.getByRole('alert')).toHaveTextContent('son teslim tarihinden önce');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('mevcut zamanlama düzenlemede işaretli gelir; yayındaki ödevde seçenek yok', () => {
    const at = new Date(Date.now() + DAY).toISOString();
    const draft = { ...base, id: 1, dueAt: new Date(Date.now() + 7 * DAY).toISOString(), maxFileSizeBytes: 10485760 };
    const { unmount } = render(
      <AssignmentForm initial={{ ...draft, isPublished: false, scheduledPublishAt: at }} onSubmit={vi.fn()} />,
    );
    expect(screen.getByTestId('assignment-schedule-toggle')).toBeChecked();
    expect(screen.getByTestId('assignment-schedule-input')).toHaveValue(toLocalInput(at));
    unmount();
    render(<AssignmentForm initial={{ ...draft, isPublished: true, scheduledPublishAt: null }} onSubmit={vi.fn()} />);
    expect(screen.queryByTestId('assignment-schedule')).toBeNull();
  });
});

describe('DuplicateAssignmentModal', () => {
  const courses = [
    { id: 1, code: 'CEN317', name: 'Yazılım Mühendisliği' },
    { id: 2, code: 'CEN304', name: 'Veritabanı' },
  ];
  const source = { id: 7, courseId: 1, title: 'Proje', dueAt: new Date(Date.now() - DAY).toISOString() };

  test('hedef ders, başlık ve yeni teslim tarihiyle onSave çağırır', async () => {
    const onSave = vi.fn().mockResolvedValue();
    render(<DuplicateAssignmentModal open assignment={source} courses={courses} onSave={onSave} onClose={() => {}} />);
    expect(screen.getByTestId('course-select')).toHaveValue('1');
    // Geçmiş teslim tarihli kaynakta varsayılan tarih gelecekte olur
    expect(new Date(screen.getByTestId('duplicate-due').value).getTime()).toBeGreaterThan(Date.now());

    fireEvent.change(screen.getByTestId('course-select'), { target: { value: '2' } });
    const due = toLocalInput(Date.now() + 10 * DAY);
    fireEvent.change(screen.getByTestId('duplicate-due'), { target: { value: due } });
    fireEvent.click(screen.getByTestId('duplicate-save'));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave).toHaveBeenCalledWith({ courseId: 2, dueAt: new Date(due).toISOString(), title: 'Proje' });
  });

  test('sunucu hatasını gösterir', async () => {
    const err = {
      response: { status: 403, data: { error: { code: 'X', message: 'Hedef dersin eğitmeni değilsiniz' } } },
    };
    render(
      <DuplicateAssignmentModal
        open
        assignment={source}
        courses={courses}
        onSave={vi.fn().mockRejectedValue(err)}
        onClose={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('duplicate-save'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Hedef dersin eğitmeni değilsiniz');
  });
});
