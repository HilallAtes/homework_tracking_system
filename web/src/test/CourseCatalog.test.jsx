import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { services } from '../api/client';
import CourseCatalog from '../pages/CourseCatalog';

const course = (id, code, name, term, enrolled, fullName = 'Dr. Ayşe') => ({
  id,
  code,
  name,
  term,
  enrolled,
  studentCount: enrolled ? 1 : 0,
  instructor: { id: 9, fullName },
});

function renderCatalog() {
  return render(
    <MemoryRouter>
      <CourseCatalog />
    </MemoryRouter>,
  );
}

afterEach(() => vi.restoreAllMocks());

describe('CourseCatalog', () => {
  test('dersleri listeler; kayıtlı derste "Derse git", diğerlerinde "Kayıt Ol" gösterir', async () => {
    vi.spyOn(services, 'getCourseCatalog').mockResolvedValue({
      items: [
        course(1, 'CEN317', 'Mühendislik Tasarımı', '2026 Güz', true),
        course(2, 'CEN301', 'Veritabanı', '2026 Güz', false),
      ],
    });
    renderCatalog();

    const cards = await screen.findAllByTestId('catalog-card');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByTestId('catalog-enrolled')).toBeInTheDocument();
    expect(within(cards[0]).getByRole('link', { name: 'Derse git' })).toHaveAttribute('href', '/courses/1');
    expect(within(cards[1]).getByTestId('catalog-enroll')).toHaveTextContent('Kayıt Ol');
  });

  test('"Kayıt Ol" kodsuz kayıt yapar ve kartı kayıtlı olarak günceller', async () => {
    vi.spyOn(services, 'getCourseCatalog').mockResolvedValue({
      items: [course(2, 'CEN301', 'Veritabanı', '2026 Güz', false)],
    });
    vi.spyOn(services, 'enrollCourse').mockResolvedValue({
      course: { ...course(2, 'CEN301', 'Veritabanı', '2026 Güz', true), studentCount: 5 },
    });
    renderCatalog();

    fireEvent.click(await screen.findByTestId('catalog-enroll'));

    expect(await screen.findByTestId('catalog-enrolled')).toBeInTheDocument();
    expect(services.enrollCourse).toHaveBeenCalledWith(2);
    expect(screen.getByTestId('catalog-card')).toHaveTextContent('5 öğrenci');
    expect(screen.queryByTestId('catalog-enroll')).not.toBeInTheDocument();
  });

  test('arama ve dönem filtresi listeyi daraltır', async () => {
    vi.spyOn(services, 'getCourseCatalog').mockResolvedValue({
      items: [
        course(1, 'CEN317', 'Mühendislik Tasarımı', '2026 Güz', false),
        course(2, 'CEN301', 'Veritabanı', '2026 Güz', false, 'Dr. Umut'),
        course(3, 'CEN202', 'Algoritmalar', '2026 Bahar', false),
      ],
    });
    renderCatalog();
    await screen.findAllByTestId('catalog-card');

    fireEvent.change(screen.getByTestId('catalog-search'), { target: { value: 'umut' } });
    expect(screen.getAllByTestId('catalog-card')).toHaveLength(1);
    expect(screen.getByTestId('catalog-card')).toHaveTextContent('Veritabanı');

    fireEvent.change(screen.getByTestId('catalog-search'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('catalog-term'), { target: { value: '2026 Bahar' } });
    expect(screen.getAllByTestId('catalog-card')).toHaveLength(1);
    expect(screen.getByTestId('catalog-card')).toHaveTextContent('Algoritmalar');

    fireEvent.change(screen.getByTestId('catalog-search'), { target: { value: 'yok böyle ders' } });
    expect(screen.getByTestId('catalog-empty')).toHaveTextContent('Aramanıza uyan ders bulunamadı');
  });
});
