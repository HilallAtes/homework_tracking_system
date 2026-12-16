import { fireEvent, render, screen } from '@testing-library/react';
import GradeForm, { validatePoints } from '../components/GradeForm';

const type = (v) => fireEvent.change(screen.getByTestId('grade-input'), { target: { value: v } });

describe('GradeForm (not formu)', () => {
  test('puan aralığı ve ondalık kontrolü', () => {
    expect(validatePoints('', 100)).toMatch(/Puan girin/);
    expect(validatePoints('101', 100)).toMatch(/0 ile 100/);
    expect(validatePoints('-1', 100)).toMatch(/0 ile 100/);
    expect(validatePoints('80.123', 100)).toMatch(/2 ondalık/);
    expect(validatePoints('80.5', 100)).toBeNull();
  });

  test('geçersiz puanda sunucuya istek atmaz', () => {
    const onSave = vi.fn();
    render(<GradeForm maxPoints={50} onSave={onSave} />);
    type('60');
    fireEvent.click(screen.getByTestId('grade-save'));
    expect(screen.getByTestId('grade-error')).toHaveTextContent('0 ile 50');
    expect(onSave).not.toHaveBeenCalled();
  });

  test('güncellemede önceki puanı gösterir', async () => {
    const onSave = vi.fn().mockResolvedValue({ grade: { points: 80 }, previousPoints: 60 });
    render(<GradeForm initialPoints={60} maxPoints={100} onSave={onSave} />);
    type('80');
    fireEvent.click(screen.getByTestId('grade-save'));
    expect(await screen.findByTestId('grade-info')).toHaveTextContent('Güncellendi (önceki: 60)');
    expect(onSave).toHaveBeenCalledWith(80);
  });

  test('sunucunun points alan hatasını gösterir', async () => {
    const err = {
      response: {
        status: 409,
        data: { error: { code: 'NOT_LATEST_VERSION', message: 'Not yalnızca son sürüme girilebilir', details: [] } },
      },
    };
    render(<GradeForm maxPoints={100} onSave={vi.fn().mockRejectedValue(err)} />);
    type('70');
    fireEvent.click(screen.getByTestId('grade-save'));
    expect(await screen.findByTestId('grade-error')).toHaveTextContent('son sürüme');
  });
});
