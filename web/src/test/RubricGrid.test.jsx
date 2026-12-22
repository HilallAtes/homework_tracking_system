import { fireEvent, render, screen } from '@testing-library/react';
import GradeForm from '../components/GradeForm';
import { initialRubricValue, rubricTotal, validateRubricValue } from '../components/RubricGrid';
import { rubricEditorIssue, toRubricPayload } from '../components/RubricEditor';

const CRITERIA = [
  {
    id: 11,
    position: 0,
    title: 'İçerik',
    description: 'Gereksinimler eksiksiz mi?',
    maxPoints: 60,
    levels: [
      { label: 'Mükemmel', points: 60 },
      { label: 'Yeterli', points: 40 },
    ],
  },
  { id: 12, position: 1, title: 'Biçim', description: '', maxPoints: 40, levels: [] },
];

const pointsInputs = () => screen.getAllByTestId('rubric-points');

describe('RubricGrid (rubrik puanlama tablosu)', () => {
  test('yardımcılar: toplam, doğrulama ve başlangıç değeri', () => {
    const v = initialRubricValue(CRITERIA, [{ criterionId: 11, points: 40, comment: 'iyi' }]);
    expect(v).toEqual({ 11: { points: '40', comment: 'iyi' }, 12: { points: '', comment: '' } });
    expect(rubricTotal(CRITERIA, v)).toBe(40);
    expect(validateRubricValue(CRITERIA, v)).toEqual({ 12: 'Puan girin.' });
    expect(validateRubricValue(CRITERIA, { 11: { points: '61' }, 12: { points: '0.29' } })).toEqual({
      11: '0 ile 60 arasında olmalı.',
    });
    expect(rubricTotal(CRITERIA, { 11: { points: '0.1' }, 12: { points: '0.2' } })).toBe(0.3);
  });

  test('düzey seçimi ve elle giriş toplamı kendiliğinden günceller', () => {
    render(<GradeForm rubric={CRITERIA} maxPoints={100} onSave={vi.fn()} />);
    expect(screen.getByTestId('rubric-grid')).toBeInTheDocument();
    expect(screen.queryByTestId('grade-input')).not.toBeInTheDocument();
    expect(screen.getByTestId('rubric-total')).toHaveTextContent('Toplam: 0 / 100');

    fireEvent.click(screen.getByRole('button', { name: 'Yeterli (40)' }));
    expect(pointsInputs()[0]).toHaveValue(40);
    expect(screen.getByRole('button', { name: 'Yeterli (40)' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.change(pointsInputs()[1], { target: { value: '35.5' } });
    expect(screen.getByTestId('rubric-total')).toHaveTextContent('Toplam: 75.5 / 100');
  });

  test('eksik ölçütte kaydetmez; doluysa toplam ve ölçüt puanlarıyla kaydeder', async () => {
    const onSave = vi.fn().mockResolvedValue({ grade: { points: 90 }, previousPoints: null });
    render(<GradeForm rubric={CRITERIA} maxPoints={100} onSave={onSave} />);

    fireEvent.click(screen.getByRole('button', { name: 'Mükemmel (60)' }));
    fireEvent.click(screen.getByTestId('grade-save'));
    expect(screen.getByTestId('rubric-error')).toHaveTextContent('Puan girin');
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(pointsInputs()[1], { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('Biçim yorumu'), { target: { value: ' Kaynakça eksik ' } });
    fireEvent.click(screen.getByTestId('grade-save'));
    expect(await screen.findByTestId('grade-info')).toHaveTextContent('Kaydedildi');
    expect(onSave).toHaveBeenCalledWith(90, [
      { criterionId: 11, points: 60, comment: '' },
      { criterionId: 12, points: 30, comment: 'Kaynakça eksik' },
    ]);
  });

  test('mevcut notun ölçüt puanlarıyla açılır', () => {
    render(
      <GradeForm
        rubric={CRITERIA}
        maxPoints={100}
        initialRubricScores={[
          { criterionId: 11, points: 50, comment: '' },
          { criterionId: 12, points: 20, comment: '' },
        ]}
        onSave={vi.fn()}
      />,
    );
    expect(screen.getByTestId('rubric-total')).toHaveTextContent('Toplam: 70 / 100');
  });

  test('rubrik yoksa tek puanlı form gösterilir', () => {
    render(<GradeForm rubric={[]} maxPoints={100} onSave={vi.fn()} />);
    expect(screen.getByTestId('grade-input')).toBeInTheDocument();
    expect(screen.queryByTestId('rubric-grid')).not.toBeInTheDocument();
  });
});

describe('RubricEditor yardımcıları', () => {
  const row = (over) => ({ title: 'A', description: '', maxPoints: '50', levels: [], ...over });

  test('toplam azami puana eşit olmalı', () => {
    expect(rubricEditorIssue([row(), row()], 100)).toBeNull();
    expect(rubricEditorIssue([row(), row({ maxPoints: '40' })], 100)).toMatch(/toplamı \(90\)/);
    expect(rubricEditorIssue([], 100)).toBeNull();
    expect(rubricEditorIssue([row({ title: ' ' }), row()], 100)).toMatch(/başlığı boş/);
    expect(rubricEditorIssue([row({ levels: [{ label: 'X', points: '60' }] }), row()], 100)).toMatch(/aşamaz/);
  });

  test('form durumunu API gövdesine çevirir', () => {
    expect(toRubricPayload([row({ title: ' İçerik ', levels: [{ label: ' İyi ', points: '40' }] })])).toEqual([
      { title: 'İçerik', description: '', maxPoints: 50, levels: [{ label: 'İyi', points: 40 }] },
    ]);
  });
});
