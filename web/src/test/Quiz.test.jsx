import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AssignmentForm, { toPayload } from '../components/AssignmentForm';
import QuizEditor, { emptyQuestion, quizEditorIssue, toQuizPayload } from '../components/QuizEditor';
import QuizTaker from '../components/QuizTaker';
import QuizAttemptReview from '../components/QuizAttemptReview';
import { services } from '../api/client';

vi.mock('../api/client', async (orig) => {
  const mod = await orig();
  return {
    ...mod,
    toast: vi.fn(),
    services: {
      ...mod.services,
      getQuiz: vi.fn(),
      saveQuiz: vi.fn(),
      getMyQuizAttempts: vi.fn(),
      startQuizAttempt: vi.fn(),
      saveQuizAnswers: vi.fn(),
      submitQuizAttempt: vi.fn(),
      setQuizManualPoints: vi.fn(),
    },
  };
});

const SETTINGS = {
  timeLimitMinutes: null,
  maxAttempts: 1,
  shuffleQuestions: false,
  showCorrectAnswers: true,
  autoReturn: true,
};

beforeEach(() => {
  Object.values(services).forEach((fn) => fn.mockReset?.());
});
afterEach(() => vi.restoreAllMocks());

describe('AssignmentForm — tür seçimi', () => {
  test('Quiz seçilince dosya alanları gizlenir ve kind: quiz gönderilir', async () => {
    const onSubmit = vi.fn().mockResolvedValue();
    render(<AssignmentForm onSubmit={onSubmit} onCancel={() => {}} />);
    expect(screen.getByLabelText('Maksimum dosya boyutu (MB)')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('assignment-kind'), { target: { value: 'quiz' } });
    expect(screen.queryByLabelText('Maksimum dosya boyutu (MB)')).toBeNull();
    fireEvent.change(screen.getByTestId('assignment-title-input'), { target: { value: 'Quiz 1' } });
    fireEvent.click(screen.getByTestId('assignment-submit'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].kind).toBe('quiz');
  });

  test('toPayload: varsayılan tür dosya', () => {
    const p = toPayload({
      title: 'x',
      description: '',
      dueAt: '2030-01-01T10:00',
      weight: 1,
      maxPoints: 10,
      allowedExtensions: ['pdf'],
      maxSizeMB: 1,
      latePolicy: 'closed',
      missingCountsAsZero: true,
      isPublished: true,
    });
    expect(p.kind).toBe('file');
  });
});

describe('QuizEditor', () => {
  test('ön denetim ve gövde dönüşümü', () => {
    const q = { ...emptyQuestion('multiple'), prompt: 'Asal', options: ['2', '4'], points: '5' };
    expect(quizEditorIssue([q])).toMatch(/doğru seçenek/);
    expect(quizEditorIssue([{ ...q, correct: [0] }])).toBeNull();
    expect(toQuizPayload([{ ...emptyQuestion('short_text'), prompt: ' Açıkla ', points: '4' }])).toEqual([
      { type: 'short_text', prompt: 'Açıkla', options: [], correct: null, points: 4 },
    ]);
  });

  test('soru eklenir, doğru cevap işaretlenir ve kaydedilir', async () => {
    services.getQuiz.mockResolvedValue({ quiz: { questions: [], settings: SETTINGS, locked: false } });
    services.saveQuiz.mockImplementation(async (_id, body) => ({
      quiz: {
        questions: body.questions.map((x, i) => ({ ...x, id: i + 1, position: i + 1 })),
        settings: body.settings,
        locked: false,
      },
    }));
    render(<QuizEditor assignment={{ id: 9, title: 'Quiz', maxPoints: 10 }} onClose={() => {}} />);
    fireEvent.click(await screen.findByTestId('add-single'));
    fireEvent.change(screen.getByTestId('q0-prompt'), { target: { value: '2 + 2 = ?' } });
    fireEvent.change(screen.getByTestId('q0-option-0'), { target: { value: '3' } });
    fireEvent.change(screen.getByTestId('q0-option-1'), { target: { value: '4' } });
    fireEvent.click(screen.getByTestId('q0-correct-1'));
    expect(screen.getByTestId('quiz-total')).toHaveTextContent('Toplam 10 / 10');
    fireEvent.change(screen.getByTestId('quiz-time-limit'), { target: { value: '15' } });
    fireEvent.click(screen.getByTestId('quiz-save'));
    await waitFor(() => expect(services.saveQuiz).toHaveBeenCalled());
    expect(services.saveQuiz).toHaveBeenCalledWith(9, {
      settings: { ...SETTINGS, timeLimitMinutes: 15 },
      questions: [{ type: 'single', prompt: '2 + 2 = ?', options: ['3', '4'], correct: 1, points: 10 }],
    });
  });

  test('deneme başladıysa sorular kilitli, yalnızca ayarlar gönderilir', async () => {
    services.getQuiz.mockResolvedValue({
      quiz: {
        questions: [{ id: 1, position: 1, type: 'true_false', prompt: 'P', options: [], correct: true, points: 10 }],
        settings: SETTINGS,
        locked: true,
      },
    });
    services.saveQuiz.mockResolvedValue({
      quiz: { questions: [], settings: SETTINGS, locked: true },
    });
    render(<QuizEditor assignment={{ id: 9, title: 'Quiz', maxPoints: 10 }} onClose={() => {}} />);
    expect(await screen.findByTestId('quiz-locked')).toBeInTheDocument();
    expect(screen.getByTestId('q0-prompt')).toBeDisabled();
    expect(screen.queryByTestId('add-single')).toBeNull();
    fireEvent.click(screen.getByTestId('quiz-save'));
    await waitFor(() => expect(services.saveQuiz).toHaveBeenCalled());
    expect(services.saveQuiz.mock.calls[0][1]).not.toHaveProperty('questions');
  });
});

const ATTEMPT = {
  id: 77,
  attemptNo: 1,
  status: 'in_progress',
  startedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 600e3).toISOString(),
  answers: {},
  questions: [
    { id: 31, position: 1, type: 'single', prompt: 'Başkent?', options: ['Ankara', 'İzmir'], points: 60 },
    { id: 32, position: 2, type: 'short_text', prompt: 'Açıklayın', options: [], points: 40 },
  ],
};

describe('QuizTaker — öğrenci', () => {
  const summary = (extra = {}) => ({
    quiz: {
      assignmentId: 5,
      settings: { timeLimitMinutes: null, maxAttempts: 1, showCorrectAnswers: true },
      questionCount: 2,
      totalPoints: 100,
      attemptsUsed: 0,
      openAttemptId: null,
      ...extra,
    },
  });

  test('başlat, cevapla (otomatik kayıt), onayla ve gönder', async () => {
    services.getQuiz.mockResolvedValue(summary());
    services.getMyQuizAttempts.mockResolvedValue({ items: [] });
    services.startQuizAttempt.mockResolvedValue({ attempt: ATTEMPT });
    services.saveQuizAnswers.mockResolvedValue({ attempt: { id: 77 } });
    services.submitQuizAttempt.mockResolvedValue({ gradeReturned: false });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<QuizTaker assignment={{ id: 5, maxPoints: 100 }} />);
    fireEvent.click(await screen.findByTestId('quiz-start'));
    expect(await screen.findAllByTestId('quiz-take-question')).toHaveLength(2);
    // Süre sayacı denemenin bitişine göre işler
    expect(screen.getByTestId('countdown')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('answer-31-0'));
    expect(screen.getByTestId('quiz-save-state')).toHaveTextContent('Kaydedilmemiş');
    await waitFor(() => expect(services.saveQuizAnswers).toHaveBeenCalledWith(5, 77, { 31: 0 }), { timeout: 3000 });
    expect(await screen.findByTestId('quiz-save-state')).toHaveTextContent('Tüm cevaplar kaydedildi');

    fireEvent.change(screen.getByTestId('answer-32-text'), { target: { value: 'Cevabım' } });
    services.getQuiz.mockResolvedValue(summary({ attemptsUsed: 1 }));
    services.getMyQuizAttempts.mockResolvedValue({
      items: [
        {
          id: 77,
          attemptNo: 1,
          status: 'submitted',
          submittedAt: new Date().toISOString(),
          grade: null,
          results: null,
        },
      ],
    });
    fireEvent.click(screen.getByTestId('quiz-submit'));
    expect(confirm).toHaveBeenCalled();
    await waitFor(() => expect(services.submitQuizAttempt).toHaveBeenCalledWith(5, 77, { 31: 0, 32: 'Cevabım' }));
    expect(await screen.findByTestId('quiz-grade-pending')).toBeInTheDocument();
    expect(screen.getByTestId('quiz-closed')).toHaveTextContent('Deneme hakkınız kalmadı');
  });

  test('onay verilmezse gönderilmez', async () => {
    services.getQuiz.mockResolvedValue(summary({ openAttemptId: 77 }));
    services.getMyQuizAttempts.mockResolvedValue({ items: [] });
    services.startQuizAttempt.mockResolvedValue({ attempt: { ...ATTEMPT, answers: { 31: 1 } } });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<QuizTaker assignment={{ id: 5, maxPoints: 100 }} />);
    expect(await screen.findByTestId('quiz-start')).toHaveTextContent('devam et');
    fireEvent.click(screen.getByTestId('quiz-start'));
    expect(await screen.findByTestId('answer-31-1')).toBeChecked();
    fireEvent.click(screen.getByTestId('quiz-submit'));
    expect(services.submitQuizAttempt).not.toHaveBeenCalled();
  });

  test('geri verilen not soru bazında ve doğru cevaplarla gösterilir', async () => {
    services.getQuiz.mockResolvedValue(summary({ attemptsUsed: 1 }));
    services.getMyQuizAttempts.mockResolvedValue({
      items: [
        {
          id: 77,
          attemptNo: 1,
          status: 'submitted',
          submittedAt: new Date().toISOString(),
          grade: { finalPoints: 60, latePenaltyApplied: 0 },
          results: [
            { ...ATTEMPT.questions[0], correct: 0, answer: 1, awardedPoints: 0, needsManual: false },
            { ...ATTEMPT.questions[1], correct: null, answer: 'x', awardedPoints: 40, needsManual: true },
          ],
        },
      ],
    });
    render(<QuizTaker assignment={{ id: 5, maxPoints: 100 }} />);
    expect(await screen.findByTestId('quiz-score')).toHaveTextContent('60');
    expect(screen.getByTestId('quiz-correct')).toHaveTextContent('Doğru cevap: Ankara');
    expect(screen.getByText(/Cevabınız: İzmir/)).toBeInTheDocument();
  });
});

describe('QuizAttemptReview — eğitmen', () => {
  test('açık uçlu soruya puan verilir ve geri verilir', async () => {
    services.setQuizManualPoints.mockResolvedValue({});
    const onSaved = vi.fn();
    const attempt = {
      id: 77,
      attemptNo: 1,
      status: 'submitted',
      isLatest: true,
      autoPoints: 60,
      manualPoints: 0,
      needsReview: true,
      grade: { returnedAt: null },
      results: [
        { ...ATTEMPT.questions[0], correct: 0, answer: 0, awardedPoints: 60, needsManual: false },
        { ...ATTEMPT.questions[1], correct: 'Örnek', answer: 'Cevap', awardedPoints: null, needsManual: true },
      ],
    };
    render(<QuizAttemptReview assignmentId={5} attempt={attempt} onSaved={onSaved} />);
    expect(screen.getByTestId('quiz-needs-review')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('manual-points-32'), { target: { value: '50' } });
    fireEvent.click(screen.getByTestId('manual-save'));
    expect(await screen.findByRole('alert')).toHaveTextContent('0–40');
    fireEvent.change(screen.getByTestId('manual-points-32'), { target: { value: '35' } });
    fireEvent.click(screen.getByTestId('manual-save-return'));
    await waitFor(() =>
      expect(services.setQuizManualPoints).toHaveBeenCalledWith(5, 77, [{ questionId: 32, points: 35 }], {
        returnNow: true,
      }),
    );
    expect(onSaved).toHaveBeenCalled();
  });
});
