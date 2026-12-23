import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { services } from '../api/client';
import { PeerReviewPanel, PeerReviewStudentCard } from '../components/PeerReview';

afterEach(() => vi.restoreAllMocks());

const settings = {
  assignmentId: 7,
  reviewsPerStudent: 2,
  anonymous: true,
  reviewDueAt: '2099-12-20T09:00:00Z',
  useRubric: false,
  distributedAt: '2099-12-11T09:00:00Z',
};

const task = (id, extra = {}) => ({
  id,
  submittedAt: null,
  score: null,
  comment: '',
  rubricScores: null,
  author: null,
  label: `Teslim ${id}`,
  submission: {
    id: 100 + id,
    version: 1,
    submittedAt: '2099-12-09T09:00:00Z',
    file: { id: 50 + id, originalName: `yazi${id}.pdf`, sizeBytes: 10 },
  },
  ...extra,
});

describe('PeerReviewStudentCard', () => {
  test('kapalıysa kart gösterilmez', async () => {
    const get = vi
      .spyOn(services, 'getPeerReviewTasks')
      .mockResolvedValue({ enabled: false, settings: null, items: [] });
    vi.spyOn(services, 'getReceivedPeerReviews').mockResolvedValue({ enabled: false, settings: null, items: [] });
    const { container } = render(<PeerReviewStudentCard assignmentId={7} />);
    await waitFor(() => expect(get).toHaveBeenCalledWith(7));
    expect(container).toBeEmptyDOMElement();
  });

  test('görevleri listeler, dosya indirir, puan ve yorum gönderir; gelen değerlendirmeleri gösterir', async () => {
    vi.spyOn(services, 'getPeerReviewTasks').mockResolvedValue({
      enabled: true,
      settings,
      mode: 'score',
      criteria: [],
      canReview: true,
      items: [task(1), task(2, { submittedAt: '2099-12-12T09:00:00Z', score: 3, comment: 'Eski' })],
    });
    vi.spyOn(services, 'getReceivedPeerReviews').mockResolvedValue({
      enabled: true,
      settings,
      mode: 'score',
      criteria: [],
      pending: 1,
      items: [
        {
          id: 9,
          submittedAt: '2099-12-12T10:00:00Z',
          score: 4,
          comment: 'Akıcı bir yazı',
          rubricScores: null,
          reviewer: null,
          label: 'Değerlendirici 1',
        },
      ],
    });
    const download = vi.spyOn(services, 'downloadSubmissionFile').mockResolvedValue();
    const submit = vi.spyOn(services, 'submitPeerReview').mockResolvedValue({ review: task(1, { score: 5 }) });

    render(<PeerReviewStudentCard assignmentId={7} />);
    const card = await screen.findByTestId('peer-review-card');
    expect(card).toHaveTextContent('Anonim');
    const tasks = within(card).getAllByTestId('peer-task');
    expect(tasks).toHaveLength(2);
    expect(within(tasks[1]).getByTestId('peer-task-done')).toHaveTextContent('3/5');

    fireEvent.click(within(tasks[0]).getByTestId('peer-download'));
    expect(download).toHaveBeenCalledWith(51, 'yazi1.pdf');

    const send = within(tasks[0]).getByTestId('peer-submit');
    expect(send).toBeDisabled();
    fireEvent.change(within(tasks[0]).getByTestId('peer-score'), { target: { value: '5' } });
    fireEvent.change(within(tasks[0]).getByTestId('peer-comment'), { target: { value: 'Güzel' } });
    fireEvent.click(send);
    await waitFor(() => expect(submit).toHaveBeenCalledWith(1, { score: 5, comment: 'Güzel' }));

    const received = screen.getByTestId('peer-received');
    expect(within(received).getByTestId('peer-received-item')).toHaveTextContent('Değerlendirici 1');
    expect(received).toHaveTextContent('Akıcı bir yazı');
    expect(received).toHaveTextContent('1 değerlendirme henüz gönderilmedi');
  });

  test('rubrik modunda her ölçüt puanlanır', async () => {
    const criteria = [
      { id: 3, title: 'İçerik', description: '', maxPoints: 60 },
      { id: 4, title: 'Dil', description: '', maxPoints: 40 },
    ];
    vi.spyOn(services, 'getPeerReviewTasks').mockResolvedValue({
      enabled: true,
      settings: { ...settings, useRubric: true },
      mode: 'rubric',
      criteria,
      canReview: true,
      items: [task(1)],
    });
    vi.spyOn(services, 'getReceivedPeerReviews').mockResolvedValue({
      enabled: true,
      settings,
      mode: 'rubric',
      criteria,
      pending: 0,
      items: [],
    });
    const submit = vi.spyOn(services, 'submitPeerReview').mockResolvedValue({ review: task(1) });
    render(<PeerReviewStudentCard assignmentId={7} />);
    const t = await screen.findByTestId('peer-task');
    fireEvent.change(within(t).getByTestId('peer-criterion-3'), { target: { value: '50' } });
    expect(within(t).getByTestId('peer-submit')).toBeDisabled();
    fireEvent.change(within(t).getByTestId('peer-criterion-4'), { target: { value: '30' } });
    fireEvent.click(within(t).getByTestId('peer-submit'));
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith(1, {
        comment: '',
        rubricScores: [
          { criterionId: 3, points: 50 },
          { criterionId: 4, points: 30 },
        ],
      }),
    );
  });

  test('süre dolunca form gösterilmez', async () => {
    vi.spyOn(services, 'getPeerReviewTasks').mockResolvedValue({
      enabled: true,
      settings,
      mode: 'score',
      criteria: [],
      canReview: false,
      items: [task(1)],
    });
    vi.spyOn(services, 'getReceivedPeerReviews').mockResolvedValue({
      enabled: true,
      settings,
      mode: 'score',
      criteria: [],
      pending: 0,
      items: [],
    });
    render(<PeerReviewStudentCard assignmentId={7} />);
    await screen.findByTestId('peer-task');
    expect(screen.queryByTestId('peer-submit')).toBeNull();
    expect(screen.getByText('Değerlendirme süresi doldu.')).toBeInTheDocument();
  });
});

describe('PeerReviewPanel (eğitmen)', () => {
  const assignment = { id: 7, dueAt: '2099-12-10T09:00:00Z', isPublished: true };

  test('akran değerlendirmesini açar', async () => {
    vi.spyOn(services, 'getPeerReviewSettings').mockResolvedValue({ eligible: true, hasRubric: false, settings: null });
    const save = vi.spyOn(services, 'savePeerReviewSettings').mockResolvedValue({ settings });
    render(<PeerReviewPanel assignment={assignment} />);
    const panel = await screen.findByTestId('peer-review-panel');
    expect(within(panel).queryByTestId('peer-distribute')).toBeNull();
    expect(within(panel).getByTestId('peer-use-rubric')).toBeDisabled();
    fireEvent.change(within(panel).getByTestId('peer-count'), { target: { value: '3' } });
    fireEvent.click(within(panel).getByTestId('peer-anonymous'));
    fireEvent.click(within(panel).getByTestId('peer-save'));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const [id, payload] = save.mock.calls[0];
    expect(id).toBe(7);
    expect(payload).toMatchObject({ reviewsPerStudent: 3, anonymous: false, useRubric: false });
    // Varsayılan son tarih teslimden 7 gün sonra
    expect(new Date(payload.reviewDueAt).getTime()).toBeCloseTo(new Date('2099-12-17T09:00:00Z').getTime(), -5);
  });

  test('özet tablosu, adlar ve "Dağıt"', async () => {
    vi.spyOn(services, 'getPeerReviewSettings').mockResolvedValue({ eligible: true, hasRubric: true, settings });
    vi.spyOn(services, 'getPeerReviewOverview').mockResolvedValue({
      settings,
      mode: 'score',
      criteria: [],
      stats: { totalTasks: 2, completedTasks: 1, completionRate: 50 },
      students: [
        { student: { id: 1, fullName: 'Ali' }, assigned: 1, completed: 1, received: 0, averageReceived: null },
        { student: { id: 2, fullName: 'Ayşe' }, assigned: 1, completed: 0, received: 1, averageReceived: 4 },
      ],
      items: [
        {
          id: 1,
          submittedAt: '2099-12-12T09:00:00Z',
          score: 4,
          comment: 'İyi',
          rubricScores: null,
          reviewer: { id: 1, fullName: 'Ali' },
          author: { id: 2, fullName: 'Ayşe' },
          submission: { id: 5, file: null },
        },
      ],
    });
    const dist = vi.spyOn(services, 'distributePeerReviews').mockResolvedValue({ created: 2, settings });
    render(<PeerReviewPanel assignment={assignment} />);
    const overview = await screen.findByTestId('peer-overview');
    expect(screen.getByTestId('peer-stats')).toHaveTextContent('1/2 değerlendirme tamamlandı');
    expect(within(overview).getAllByTestId('peer-student-row')).toHaveLength(2);
    expect(within(overview).getByTestId('peer-overview-item')).toHaveTextContent('Ali → Ayşe');
    fireEvent.click(screen.getByTestId('peer-distribute'));
    await waitFor(() => expect(dist).toHaveBeenCalledWith(7));
  });

  test('uygun olmayan ödevde panel gösterilmez', async () => {
    const get = vi
      .spyOn(services, 'getPeerReviewSettings')
      .mockResolvedValue({ eligible: false, hasRubric: false, settings: null });
    const { container } = render(<PeerReviewPanel assignment={assignment} />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
