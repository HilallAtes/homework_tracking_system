import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AssignmentForm, { toPayload } from '../components/AssignmentForm';
import { services } from '../api/client';

vi.mock('../api/client', async (orig) => {
  const mod = await orig();
  return {
    ...mod,
    services: { ...mod.services, getCourseStudents: vi.fn() },
  };
});

const STUDENTS = [
  { id: 11, fullName: 'Ali Kaya', email: 'ali@example.com' },
  { id: 12, fullName: 'Veli Ak', email: 'veli@example.com' },
];

beforeEach(() => {
  services.getCourseStudents.mockReset();
  services.getCourseStudents.mockResolvedValue({ items: STUDENTS });
});

describe('AssignmentForm — atanan öğrenciler', () => {
  test('courseId yoksa bölüm gösterilmez ve assigneeIds gönderilmez', async () => {
    const onSubmit = vi.fn().mockResolvedValue();
    render(<AssignmentForm onSubmit={onSubmit} onCancel={() => {}} />);
    expect(screen.queryByTestId('assignment-assignees')).toBeNull();
    expect(services.getCourseStudents).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('assignment-title-input'), { target: { value: 'Ödev' } });
    fireEvent.click(screen.getByTestId('assignment-submit'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('assigneeIds');
  });

  test('varsayılan tüm sınıf: assigneeIds null gönderilir', async () => {
    const onSubmit = vi.fn().mockResolvedValue();
    render(<AssignmentForm courseId={5} onSubmit={onSubmit} onCancel={() => {}} />);
    expect(screen.getByTestId('assign-all')).toBeChecked();
    fireEvent.change(screen.getByTestId('assignment-title-input'), { target: { value: 'Ödev' } });
    fireEvent.click(screen.getByTestId('assignment-submit'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].assigneeIds).toBeNull();
  });

  test('seçili öğrenciler işaretlenip gönderilir', async () => {
    const onSubmit = vi.fn().mockResolvedValue();
    render(<AssignmentForm courseId={5} onSubmit={onSubmit} onCancel={() => {}} />);
    fireEvent.change(screen.getByTestId('assignment-title-input'), { target: { value: 'Ödev' } });
    fireEvent.click(screen.getByTestId('assign-selected'));
    await screen.findByTestId('assignee-list');
    expect(services.getCourseStudents).toHaveBeenCalledWith(5);

    // Hiç öğrenci seçilmeden gönderilemez
    fireEvent.click(screen.getByTestId('assignment-submit'));
    expect(await screen.findByRole('alert')).toHaveTextContent('En az bir öğrenci');
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('assignee-12'));
    expect(screen.getByText(/1 öğrenci seçildi/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('assignment-submit'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].assigneeIds).toEqual([12]);
  });

  test('düzenlemede mevcut atama işaretli gelir; dersten ayrılan öğrenci düşer', async () => {
    const onSubmit = vi.fn().mockResolvedValue();
    const initial = {
      title: 'Ödev',
      dueAt: new Date(Date.now() + 7 * 864e5).toISOString(),
      maxFileSizeBytes: 10485760,
      isPublished: true,
      assigneeIds: [11, 99],
    };
    render(<AssignmentForm courseId={5} initial={initial} onSubmit={onSubmit} onCancel={() => {}} />);
    expect(screen.getByTestId('assign-selected')).toBeChecked();
    expect(await screen.findByTestId('assignee-11')).toBeChecked();
    expect(screen.getByTestId('assignee-12')).not.toBeChecked();

    fireEvent.click(screen.getByTestId('assign-all'));
    fireEvent.click(screen.getByTestId('assign-selected'));
    fireEvent.click(screen.getByTestId('assignment-submit'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].assigneeIds).toEqual([11]);
  });

  test('toPayload: assignMode yoksa alan yok, all → null, selected → liste', () => {
    const f = {
      title: 'x',
      description: '',
      dueAt: new Date().toISOString(),
      weight: 1,
      maxPoints: 1,
      allowedExtensions: ['pdf'],
      maxSizeMB: 1,
      latePolicy: 'closed',
      missingCountsAsZero: true,
      isPublished: true,
    };
    expect(toPayload(f)).not.toHaveProperty('assigneeIds');
    expect(toPayload({ ...f, assignMode: 'all', assigneeIds: [3] }).assigneeIds).toBeNull();
    expect(toPayload({ ...f, assignMode: 'selected', assigneeIds: [3] }).assigneeIds).toEqual([3]);
  });
});
