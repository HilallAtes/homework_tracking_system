import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { services } from '../api/client';
import GradeForm from '../components/GradeForm';
import TeacherGrading from '../pages/TeacherGrading';

vi.mock('react-chartjs-2', () => ({ Bar: () => <div /> }));

afterEach(() => vi.restoreAllMocks());

const type = (v) => fireEvent.change(screen.getByTestId('grade-input'), { target: { value: v } });

describe('GradeForm — notu geri verme', () => {
  test('"Kaydet" taslak kaydeder, "Kaydet ve geri ver" returnNow gönderir', async () => {
    const onSave = vi
      .fn()
      .mockResolvedValueOnce({ grade: { points: 70, returnedAt: null }, previousPoints: null })
      .mockResolvedValueOnce({ grade: { points: 75, returnedAt: '2026-12-01T10:00:00Z' }, previousPoints: 70 });
    render(<GradeForm maxPoints={100} onSave={onSave} />);
    type('70');
    fireEvent.click(screen.getByTestId('grade-save'));
    expect(await screen.findByTestId('grade-info')).toHaveTextContent('Kaydedildi • taslak');
    expect(onSave).toHaveBeenLastCalledWith(70);

    type('75');
    fireEvent.click(screen.getByTestId('grade-save-return'));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave).toHaveBeenLastCalledWith(75, undefined, { returnNow: true });
    expect(await screen.findByTestId('grade-info')).toHaveTextContent('geri verildi');
  });

  test('not zaten geri verildiyse yalnızca "Kaydet" gösterilir', () => {
    render(<GradeForm initialPoints={80} maxPoints={100} returned onSave={vi.fn()} />);
    expect(screen.getByTestId('grade-save')).toHaveTextContent('Kaydet');
    expect(screen.queryByTestId('grade-save-return')).toBeNull();
  });

  test('rubrikli formda da "Kaydet ve geri ver" returnNow gönderir', async () => {
    const rubric = [{ id: 11, title: 'İçerik', maxPoints: 10, levels: [] }];
    const onSave = vi.fn().mockResolvedValue({ grade: { points: 8, returnedAt: '2026-12-01T10:00:00Z' } });
    render(<GradeForm rubric={rubric} maxPoints={10} onSave={onSave} />);
    const input = screen.getByRole('spinbutton');
    fireEvent.change(input, { target: { value: '8' } });
    fireEvent.click(screen.getByTestId('grade-save-return'));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0]).toBe(8);
    expect(onSave.mock.calls[0][2]).toEqual({ returnNow: true });
  });
});

const row = (id, name, grade) => ({
  student: { id, fullName: name, email: `${name}@x` },
  status: 'submitted',
  extension: null,
  latestSubmission: { id: id * 10, version: 1, isLate: false, submittedAt: '2026-12-01T09:00:00Z', file: null },
  grade,
});
const g = (id, points, returnedAt) => ({
  id,
  points,
  latePenaltyApplied: 0,
  finalPoints: points,
  returnedAt,
  rubricScores: [],
});

describe('TeacherGrading — taslak/geri verildi', () => {
  test('durum rozetlerini gösterir; "Tümünü geri ver" taslakları geri verir', async () => {
    vi.spyOn(services, 'getAssignment').mockResolvedValue({
      assignment: { id: 5, courseId: 1, title: 'Ödev 1', dueAt: '2026-12-10T09:00:00Z', maxPoints: 100 },
    });
    vi.spyOn(services, 'getRubric').mockResolvedValue({ rubric: { criteria: [] } });
    // İstatistik ve benzerlik panelleri bu testin konusu değil: yüklenmede kalsınlar
    vi.spyOn(services, 'getAssignmentGradeStats').mockReturnValue(new Promise(() => {}));
    vi.spyOn(services, 'getAssignmentSimilarity').mockReturnValue(new Promise(() => {}));
    const list = vi
      .spyOn(services, 'getAssignmentSubmissions')
      .mockResolvedValueOnce({
        items: [
          row(1, 'Ali', g(101, 70, null)),
          row(2, 'Veli', g(102, 90, '2026-12-02T10:00:00Z')),
          row(3, 'Ayşe', g(103, 60, null)),
        ],
      })
      .mockResolvedValue({
        items: [
          row(1, 'Ali', g(101, 70, '2026-12-03T10:00:00Z')),
          row(2, 'Veli', g(102, 90, '2026-12-02T10:00:00Z')),
          row(3, 'Ayşe', g(103, 60, '2026-12-03T10:00:00Z')),
        ],
      });
    const ret = vi.spyOn(services, 'returnAssignmentGrades').mockResolvedValue({ returnedCount: 2 });

    render(
      <MemoryRouter initialEntries={['/grading/5']}>
        <Routes>
          <Route path="/grading/:assignmentId" element={<TeacherGrading />} />
        </Routes>
      </MemoryRouter>,
    );

    const states = await screen.findAllByTestId('grade-state');
    expect(states.map((s) => s.textContent)).toEqual(['Taslak', 'Geri verildi', 'Taslak']);
    expect(screen.getAllByTestId('grade-save-return')).toHaveLength(2);

    expect(screen.getByTestId('return-all')).toHaveTextContent('Tümünü geri ver (2)');
    fireEvent.click(screen.getByTestId('return-all'));
    await waitFor(() => expect(ret).toHaveBeenCalledWith(5, undefined));
    await waitFor(() => expect(screen.queryByTestId('return-all')).toBeNull());
    expect(screen.getAllByTestId('grade-state').map((s) => s.textContent)).toEqual([
      'Geri verildi',
      'Geri verildi',
      'Geri verildi',
    ]);
    expect(list).toHaveBeenCalledTimes(2);
  });
});
