import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { services } from '../api/client';
import AssignmentDetail from '../pages/AssignmentDetail';
import TeacherGrading from '../pages/TeacherGrading';

vi.mock('react-chartjs-2', () => ({ Bar: () => <div /> }));

afterEach(() => vi.restoreAllMocks());

const comment = (id, author, body) => ({
  id,
  assignmentId: 7,
  studentId: 1,
  author,
  body,
  createdAt: '2026-12-01T09:00:00Z',
});
const aliUser = { id: 1, fullName: 'Ali', role: 'student' };
const hocaUser = { id: 9, fullName: 'Hoca', role: 'instructor' };

describe('AssignmentDetail — muafiyet ve özel yorumlar', () => {
  const base = {
    id: 7,
    courseId: 1,
    kind: 'file',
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
    myStatus: 'missing',
    isGroup: false,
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
    vi.spyOn(services, 'getServerTime').mockResolvedValue({ now: new Date().toISOString() });
    vi.spyOn(services, 'getRubric').mockResolvedValue({ rubric: { criteria: [] } });
    vi.spyOn(services, 'getMySubmissions').mockResolvedValue({ items: [] });
  });

  test('muaf öğrenciye bilgi ve "Muaf" rozeti gösterilir', async () => {
    vi.spyOn(services, 'getAssignment').mockResolvedValue({ assignment: { ...base, excused: true } });
    vi.spyOn(services, 'getPrivateComments').mockResolvedValue({ items: [] });
    mount();
    expect(await screen.findByTestId('excused-banner')).toHaveTextContent('Bu ödevden muaf tutuldunuz');
    expect(screen.getByTestId('status-badge')).toHaveTextContent('Muaf');
  });

  test('özel yorumları listeler ve yeni yorum gönderir', async () => {
    vi.spyOn(services, 'getAssignment').mockResolvedValue({ assignment: { ...base, excused: false } });
    const get = vi
      .spyOn(services, 'getPrivateComments')
      .mockResolvedValue({ items: [comment(1, aliUser, 'Kaynakça zorunlu mu?')] });
    const add = vi
      .spyOn(services, 'addPrivateComment')
      .mockResolvedValue({ comment: comment(2, aliUser, 'Teşekkürler') });
    mount();
    const card = await screen.findByTestId('private-comments-card');
    expect(screen.queryByTestId('excused-banner')).toBeNull();
    expect(await within(card).findByText('Kaynakça zorunlu mu?')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith(7, undefined);

    fireEvent.change(within(card).getByTestId('private-comment-input'), { target: { value: ' Teşekkürler ' } });
    fireEvent.click(within(card).getByTestId('private-comment-send'));
    await waitFor(() => expect(add).toHaveBeenCalledWith(7, 'Teşekkürler', undefined));
    expect(await within(card).findAllByTestId('private-comment')).toHaveLength(2);
  });
});

describe('TeacherGrading — muaf tutma ve özel yorumlar', () => {
  const row = (id, name, over = {}) => ({
    student: { id, fullName: name, email: `${name}@x` },
    status: 'missing',
    extension: null,
    excused: false,
    excusal: null,
    latestSubmission: null,
    grade: null,
    ...over,
  });

  const mount = () =>
    render(
      <MemoryRouter initialEntries={['/grading/7']}>
        <Routes>
          <Route path="/grading/:assignmentId" element={<TeacherGrading />} />
        </Routes>
      </MemoryRouter>,
    );

  beforeEach(() => {
    vi.spyOn(services, 'getAssignment').mockResolvedValue({
      assignment: { id: 7, courseId: 1, kind: 'file', title: 'Proje', dueAt: '2026-12-10T09:00:00Z', maxPoints: 100 },
    });
    vi.spyOn(services, 'getRubric').mockResolvedValue({ rubric: { criteria: [] } });
    vi.spyOn(services, 'getAssignmentGradeStats').mockReturnValue(new Promise(() => {}));
    vi.spyOn(services, 'getAssignmentSimilarity').mockReturnValue(new Promise(() => {}));
    vi.spyOn(services, 'getPrivateCommentSummary').mockResolvedValue({
      items: [
        {
          student: { id: 1, fullName: 'Ali', email: 'Ali@x' },
          count: 2,
          lastMessageAt: '2026-12-01T09:00:00Z',
          awaitingReply: true,
        },
      ],
    });
  });

  test('"Muaf tut" ve "Muafiyeti kaldır" uçları çağırır; muaf satır rozetlenir', async () => {
    vi.spyOn(services, 'getAssignmentSubmissions')
      .mockResolvedValueOnce({ items: [row(1, 'Ali'), row(2, 'Veli')] })
      .mockResolvedValueOnce({ items: [row(1, 'Ali', { excused: true }), row(2, 'Veli')] })
      .mockResolvedValue({ items: [row(1, 'Ali'), row(2, 'Veli')] });
    const excuse = vi.spyOn(services, 'excuseStudent').mockResolvedValue({ excusal: {} });
    const unexcuse = vi.spyOn(services, 'unexcuseStudent').mockResolvedValue({});
    mount();

    const toggles = await screen.findAllByTestId('toggle-excuse');
    expect(toggles.map((t) => t.textContent)).toEqual(['Muaf tut', 'Muaf tut']);
    fireEvent.click(toggles[0]);
    await waitFor(() => expect(excuse).toHaveBeenCalledWith(7, 1));
    expect(await screen.findByTestId('excused-badge')).toHaveTextContent('Muaf');
    expect(screen.getAllByTestId('toggle-excuse')[0]).toHaveTextContent('Muafiyeti kaldır');

    fireEvent.click(screen.getAllByTestId('toggle-excuse')[0]);
    await waitFor(() => expect(unexcuse).toHaveBeenCalledWith(7, 1));
    await waitFor(() => expect(screen.queryByTestId('excused-badge')).toBeNull());
  });

  test('özel yorum özeti gösterilir; satır açılınca öğrencinin konuşması yüklenir ve cevap gönderilir', async () => {
    vi.spyOn(services, 'getAssignmentSubmissions').mockResolvedValue({ items: [row(1, 'Ali'), row(2, 'Veli')] });
    const get = vi
      .spyOn(services, 'getPrivateComments')
      .mockResolvedValue({ items: [comment(1, aliUser, 'Soru'), comment(2, aliUser, 'Bir soru daha')] });
    const add = vi.spyOn(services, 'addPrivateComment').mockResolvedValue({ comment: comment(3, hocaUser, 'Cevap') });
    mount();

    const toggles = await screen.findAllByTestId('toggle-private-comments');
    expect(toggles[0]).toHaveTextContent('Özel yorumlar (2)');
    expect(within(toggles[0]).getByTestId('awaiting-reply')).toBeInTheDocument();
    expect(toggles[1]).toHaveTextContent('Özel yorumlar');
    expect(within(toggles[1]).queryByTestId('awaiting-reply')).toBeNull();

    fireEvent.click(toggles[0]);
    const thread = await screen.findByTestId('private-comments');
    await waitFor(() => expect(get).toHaveBeenCalledWith(7, 1));
    expect(await within(thread).findByText('Bir soru daha')).toBeInTheDocument();
    fireEvent.change(within(thread).getByTestId('private-comment-input'), { target: { value: 'Cevap' } });
    fireEvent.click(within(thread).getByTestId('private-comment-send'));
    await waitFor(() => expect(add).toHaveBeenCalledWith(7, 'Cevap', 1));
  });
});
