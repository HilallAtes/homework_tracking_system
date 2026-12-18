import { fireEvent, render, screen } from '@testing-library/react';
import { services } from '../api/client';
import GradeStatsCard from '../components/GradeStatsCard';
import SimilarityPanel, { pct } from '../components/SimilarityPanel';

// jsdom'da canvas yok: grafik yerine verisini yazan basit bir bileşen
vi.mock('react-chartjs-2', () => ({
  Bar: ({ data }) => <div data-testid="bar-chart">{data.datasets[0].data.join(',')}</div>,
}));

const student = (id, fullName) => ({ student: { id, fullName, email: `${fullName}@x` }, fileName: `${fullName}.pdf` });

afterEach(() => vi.restoreAllMocks());

describe('GradeStatsCard', () => {
  test('özet değerleri ve dağılım grafiğini gösterir', async () => {
    vi.spyOn(services, 'getAssignmentGradeStats').mockResolvedValue({
      maxPoints: 50,
      submittedCount: 3,
      gradedCount: 2,
      points: { mean: 35, median: 35, min: 25, max: 45, stdDev: 10 },
      distribution: Array.from({ length: 10 }, (_, i) => ({ min: i * 10, max: i * 10 + 10, count: i === 9 ? 1 : 0 })),
    });
    render(<GradeStatsCard assignmentId={7} />);
    expect(await screen.findByTestId('bar-chart')).toHaveTextContent('0,0,0,0,0,0,0,0,0,1');
    expect(screen.getByTestId('grade-stat-Notlanan')).toHaveTextContent('2 / 3');
    expect(screen.getByTestId('grade-stat-Ortalama')).toHaveTextContent('35');
    expect(services.getAssignmentGradeStats).toHaveBeenCalledWith(7);
  });

  test('not yoksa grafik yerine bilgi gösterir', async () => {
    vi.spyOn(services, 'getAssignmentGradeStats').mockResolvedValue({
      maxPoints: 100,
      submittedCount: 0,
      gradedCount: 0,
      points: { mean: null, median: null, min: null, max: null, stdDev: null },
      distribution: [],
    });
    render(<GradeStatsCard assignmentId={1} />);
    expect(await screen.findByTestId('grade-stats-empty')).toBeInTheDocument();
    expect(screen.getByTestId('grade-stat-Ortalama')).toHaveTextContent('—');
  });
});

describe('SimilarityPanel', () => {
  test('pct yuvarlar', () => {
    expect(pct(0.256)).toBe('%26');
  });

  test('düğmeye basınca seçilen eşikle kontrol eder ve çiftleri listeler', async () => {
    vi.spyOn(services, 'getAssignmentSimilarity').mockResolvedValue({
      threshold: 0.3,
      submissionCount: 3,
      analyzedCount: 2,
      pairs: [
        {
          students: [student(1, 'Ali'), student(2, 'Banu')],
          similarity: 0.82,
          containment: 0.95,
          exactCopy: false,
          level: 'high',
          sharedPhrases: ['bağlı listeler dizilere göre ekleme'],
        },
      ],
      skipped: [{ ...student(3, 'Cem'), reason: 'UNSUPPORTED_TYPE', message: 'metin çıkarılamıyor' }],
    });
    render(<SimilarityPanel assignmentId={5} />);
    expect(services.getAssignmentSimilarity).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('similarity-threshold'), { target: { value: '0.3' } });
    fireEvent.click(screen.getByTestId('similarity-run'));

    const pair = await screen.findByTestId('similarity-pair');
    expect(services.getAssignmentSimilarity).toHaveBeenCalledWith(5, 0.3);
    expect(pair).toHaveTextContent('Ali ↔ Banu');
    expect(pair).toHaveTextContent('%82');
    expect(pair).toHaveTextContent('Yüksek');
    expect(screen.getByTestId('similarity-skipped')).toHaveTextContent('Cem');

    fireEvent.click(screen.getByText('Ortak bölümler'));
    expect(screen.getByTestId('similarity-phrases')).toHaveTextContent('bağlı listeler');
  });

  test('benzerlik yoksa bilgi verir, hata olursa gösterir', async () => {
    const spy = vi.spyOn(services, 'getAssignmentSimilarity').mockResolvedValue({
      threshold: 0.2,
      submissionCount: 2,
      analyzedCount: 2,
      pairs: [],
      skipped: [],
    });
    render(<SimilarityPanel assignmentId={5} />);
    fireEvent.click(screen.getByTestId('similarity-run'));
    expect(await screen.findByTestId('similarity-result')).toHaveTextContent('benzerlik bulunmadı');

    spy.mockRejectedValue({ response: { status: 403, data: { error: { code: 'X', message: 'Yetkiniz yok' } } } });
    fireEvent.click(screen.getByTestId('similarity-run'));
    expect(await screen.findByText('Yetkiniz yok')).toBeInTheDocument();
  });
});
