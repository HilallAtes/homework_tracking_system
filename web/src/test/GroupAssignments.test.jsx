import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { services } from '../api/client';
import AssignmentForm, { toPayload } from '../components/AssignmentForm';
import GroupManager from '../components/GroupManager';
import AssignmentDetail from '../pages/AssignmentDetail';
import TeacherGrading from '../pages/TeacherGrading';

vi.mock('react-chartjs-2', () => ({ Bar: () => <div /> }));

afterEach(() => vi.restoreAllMocks());

const ali = { id: 1, fullName: 'Ali', email: 'ali@x' };
const veli = { id: 2, fullName: 'Veli', email: 'veli@x' };
const ayse = { id: 3, fullName: 'Ayşe', email: 'ayse@x' };

describe('AssignmentForm — Grup ödevi', () => {
  test('"Grup ödevi" işaretlenince isGroup: true gönderilir', async () => {
    const onSubmit = vi.fn().mockResolvedValue();
    render(<AssignmentForm onSubmit={onSubmit} onCancel={() => {}} />);
    fireEvent.change(screen.getByTestId('assignment-title-input'), { target: { value: 'Proje' } });
    fireEvent.click(screen.getByTestId('assignment-group-toggle'));
    expect(screen.getByText(/not grubun tüm üyelerine geçer/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('assignment-submit'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].isGroup).toBe(true);
  });

  test('düzenlemede mevcut değer korunur', () => {
    render(
      <AssignmentForm
        initial={{ title: 'X', isGroup: true, maxFileSizeBytes: 1048576 }}
        onSubmit={vi.fn()}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByTestId('assignment-group-toggle')).toBeChecked();
    expect(toPayload({ title: 'a', dueAt: '2026-12-30T10:00', allowedExtensions: ['pdf'], maxSizeMB: 1 }).isGroup).toBe(
      false,
    );
  });
});

describe('GroupManager', () => {
  const assignment = { id: 7, title: 'Proje' };

  test('grupları ve grupsuz öğrencileri listeler; seçilen öğrencilerle grup oluşturur', async () => {
    vi.spyOn(services, 'getAssignmentGroups')
      .mockResolvedValueOnce({
        isGroup: true,
        groups: [{ id: 10, name: 'Kırmızı', members: [ali], submissionCount: 1 }],
        ungroupedStudents: [veli, ayse],
      })
      .mockResolvedValue({
        isGroup: true,
        groups: [
          { id: 10, name: 'Kırmızı', members: [ali], submissionCount: 1 },
          { id: 11, name: 'Mavi', members: [veli, ayse], submissionCount: 0 },
        ],
        ungroupedStudents: [],
      });
    const create = vi.spyOn(services, 'createAssignmentGroup').mockResolvedValue({ group: {} });
    render(<GroupManager assignment={assignment} onClose={() => {}} />);

    const items = await screen.findAllByTestId('group-item');
    expect(items).toHaveLength(1);
    expect(within(items[0]).getByText(/Kırmızı/)).toBeInTheDocument();
    expect(within(items[0]).getByText('1 teslim')).toBeInTheDocument();
    // Teslim yapmış grup silinemez
    expect(within(items[0]).getByLabelText('Kırmızı grubunu sil')).toBeDisabled();
    expect(screen.getByTestId('ungrouped-info')).toHaveTextContent('Veli, Ayşe');

    fireEvent.change(screen.getByTestId('group-name-input'), { target: { value: 'Mavi' } });
    fireEvent.click(screen.getByTestId('group-pick-2'));
    fireEvent.click(screen.getByTestId('group-pick-3'));
    fireEvent.click(screen.getByTestId('group-create'));
    await waitFor(() => expect(create).toHaveBeenCalledWith(7, { name: 'Mavi', memberIds: [2, 3] }));
    expect(await screen.findAllByTestId('group-item')).toHaveLength(2);
    expect(screen.getByTestId('ungrouped-info')).toHaveTextContent('Tüm öğrenciler bir grupta.');
  });

  test('rastgele N kişilik gruplar oluşturur', async () => {
    vi.spyOn(services, 'getAssignmentGroups').mockResolvedValue({
      isGroup: true,
      groups: [],
      ungroupedStudents: [ali, veli, ayse],
    });
    const random = vi.spyOn(services, 'createRandomGroups').mockResolvedValue({ createdCount: 2 });
    render(<GroupManager assignment={assignment} onClose={() => {}} />);
    fireEvent.change(await screen.findByTestId('group-random-size'), { target: { value: '2' } });
    fireEvent.click(screen.getByTestId('group-random'));
    await waitFor(() => expect(random).toHaveBeenCalledWith(7, 2, false));
  });

  test('grup ödevi değilse uyarı gösterir', async () => {
    vi.spyOn(services, 'getAssignmentGroups').mockResolvedValue({ isGroup: false, groups: [], ungroupedStudents: [] });
    render(<GroupManager assignment={assignment} onClose={() => {}} />);
    expect(await screen.findByText(/grup ödevi değil/)).toBeInTheDocument();
  });
});

describe('AssignmentDetail — öğrencinin grubu', () => {
  const base = {
    id: 7,
    courseId: 1,
    title: 'Proje',
    description: '',
    dueAt: '2099-12-10T09:00:00Z',
    effectiveDueAt: '2099-12-10T09:00:00Z',
    allowedExtensions: ['pdf'],
    maxFileSizeBytes: 1048576,
    weight: 20,
    maxPoints: 100,
    latePolicy: 'closed',
    lateWindowHours: 0,
    latePenaltyPercent: 0,
    myStatus: 'submitted',
    isGroup: true,
    files: [],
  };

  const mount = () =>
    render(
      <MemoryRouter initialEntries={['/assignments/7']}>
        <Routes>
          <Route path="/assignments/:id" element={<AssignmentDetail />} />
        </Routes>
      </MemoryRouter>,
    );

  beforeEach(() => {
    vi.spyOn(services, 'getAssignment').mockResolvedValue({ assignment: base });
    vi.spyOn(services, 'getServerTime').mockResolvedValue({ now: new Date().toISOString() });
    vi.spyOn(services, 'getRubric').mockResolvedValue({ rubric: { criteria: [] } });
  });

  test('"Grubun: X (üyeler)" ve grubun teslim geçmişini (yükleyenle) gösterir', async () => {
    vi.spyOn(services, 'getMyGroup').mockResolvedValue({
      isGroup: true,
      group: { id: 10, name: 'Kırmızı', members: [ali, veli] },
    });
    vi.spyOn(services, 'getMySubmissions').mockResolvedValue({
      items: [
        {
          id: 50,
          version: 2,
          isLate: false,
          submittedAt: '2026-12-01T09:00:00Z',
          file: { id: 9, originalName: 'rapor.pdf', sizeBytes: 100 },
          submittedBy: { id: 2, fullName: 'Veli' },
          grade: null,
        },
      ],
    });
    mount();
    const box = await screen.findByTestId('my-group');
    expect(box).toHaveTextContent('Grubun: Kırmızı (Ali, Veli)');
    expect(screen.getByTestId('history-item')).toHaveTextContent('Yükleyen: Veli');
  });

  test('grupsuz öğrenciye uyarı gösterilir', async () => {
    vi.spyOn(services, 'getMyGroup').mockResolvedValue({ isGroup: true, group: null });
    vi.spyOn(services, 'getMySubmissions').mockResolvedValue({ items: [] });
    mount();
    expect(await screen.findByTestId('my-group')).toHaveTextContent('henüz bir gruba eklenmediniz');
    expect(screen.getByText('Grubunuz henüz teslim yapmadı.')).toBeInTheDocument();
  });
});

describe('TeacherGrading — grup satırları', () => {
  test('her grup bir satırdır; ek süre tüm üyelere verilir', async () => {
    vi.spyOn(services, 'getAssignment').mockResolvedValue({
      assignment: { id: 7, courseId: 1, title: 'Proje', dueAt: '2099-12-10T09:00:00Z', maxPoints: 100, isGroup: true },
    });
    vi.spyOn(services, 'getRubric').mockResolvedValue({ rubric: { criteria: [] } });
    vi.spyOn(services, 'getAssignmentGradeStats').mockReturnValue(new Promise(() => {}));
    vi.spyOn(services, 'getAssignmentSimilarity').mockReturnValue(new Promise(() => {}));
    vi.spyOn(services, 'getAssignmentSubmissions').mockResolvedValue({
      items: [
        {
          student: null,
          group: { id: 10, name: 'Kırmızı', members: [ali, veli] },
          status: 'submitted',
          extension: null,
          latestSubmission: {
            id: 50,
            version: 2,
            isLate: false,
            submittedAt: '2026-12-01T09:00:00Z',
            file: { id: 9, originalName: 'rapor.pdf', sizeBytes: 100 },
            submittedBy: { id: 2, fullName: 'Veli' },
          },
          grade: null,
        },
      ],
      ungroupedStudents: [ayse],
    });
    const ext = vi.spyOn(services, 'setExtension').mockResolvedValue({});

    render(
      <MemoryRouter initialEntries={['/grading/7']}>
        <Routes>
          <Route path="/grading/:assignmentId" element={<TeacherGrading />} />
        </Routes>
      </MemoryRouter>,
    );

    const row = await screen.findByTestId('grading-row');
    expect(within(row).getByTestId('grading-group-name')).toHaveTextContent('Kırmızı');
    expect(within(row).getByTestId('grading-group-members')).toHaveTextContent('Ali, Veli');
    expect(row).toHaveTextContent('Yükleyen: Veli');
    expect(screen.getByTestId('group-grading-info')).toHaveTextContent('Grupsuz öğrenciler (teslim yapamaz): Ayşe');

    fireEvent.click(within(row).getByTestId('open-extension'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Kırmızı grubu');
    const input = dialog.querySelector('input[type="datetime-local"]');
    fireEvent.change(input, { target: { value: '2099-12-20T10:00' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Kaydet/ }));
    await waitFor(() => expect(ext).toHaveBeenCalledTimes(2));
    expect(ext.mock.calls.map((c) => c[1])).toEqual([1, 2]);
  });
});
