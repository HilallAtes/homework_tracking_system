import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CourseMaterials from '../components/CourseMaterials';
import { services } from '../api/client';

const topic = (id, title, position) => ({ id, courseId: 7, title, position, createdAt: '2026-12-01T10:00:00.000Z' });

const mat = (id, title, over = {}) => ({
  id,
  courseId: 7,
  topicId: null,
  title,
  description: '',
  links: [],
  position: 0,
  isPublished: true,
  publishedAt: '2026-12-10T10:00:00.000Z',
  author: { id: 2, fullName: 'Dr. Ayşe Demir' },
  files: [],
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
  ...over,
});

const renderIt = (props) =>
  render(
    <MemoryRouter>
      <CourseMaterials courseId={7} {...props} />
    </MemoryRouter>,
  );

afterEach(() => vi.restoreAllMocks());

describe('CourseMaterials (Materyaller)', () => {
  test('öğrenci: konular altında materyal, bağlantı ve dosya; bağlantıya tıklayınca görüldü işaretlenir', async () => {
    vi.spyOn(services, 'getCourseTopics').mockResolvedValue({
      items: [topic(1, '1. Hafta: Giriş', 0), topic(2, 'Boş hafta', 1)],
    });
    vi.spyOn(services, 'getCourseMaterials').mockResolvedValue({
      items: [
        mat(10, 'Giriş slaytları', {
          topicId: 1,
          description: 'Derse gelmeden okuyun',
          links: ['https://example.com/video'],
          files: [{ id: 5, originalName: 'hafta1.pdf', sizeBytes: 2048 }],
          viewedAt: null,
        }),
      ],
    });
    const get = vi
      .spyOn(services, 'getMaterial')
      .mockResolvedValue({
        material: mat(10, 'Giriş slaytları', { topicId: 1, viewedAt: '2026-12-11T10:00:00.000Z' }),
      });

    renderIt({
      isInstructor: false,
      assignments: [{ id: 3, title: 'Ödev 1', topicId: 1, effectiveDueAt: '2026-12-20T10:00:00.000Z' }],
    });

    const sections = await screen.findAllByTestId('topic-section');
    // Öğrenci boş konuyu görmez
    expect(sections).toHaveLength(1);
    expect(sections[0]).toHaveTextContent('1. Hafta: Giriş');
    expect(within(sections[0]).getByTestId('material-file')).toHaveTextContent('hafta1.pdf');
    expect(within(sections[0]).getByRole('link', { name: 'Ödev 1' })).toHaveAttribute('href', '/assignments/3');
    expect(screen.queryByTestId('material-view-count')).toBeNull();
    expect(screen.queryByLabelText('Materyali sil')).toBeNull();
    expect(screen.queryByTestId('material-viewed')).toBeNull();

    const link = screen.getByTestId('material-link');
    expect(link).toHaveAttribute('href', 'https://example.com/video');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    fireEvent.click(link);
    await waitFor(() => expect(get).toHaveBeenCalledWith(10));
    expect(await screen.findByTestId('material-viewed')).toHaveTextContent('Görüldü');

    // Konu daraltılabilir
    fireEvent.click(within(sections[0]).getByTestId('topic-toggle'));
    expect(screen.queryByTestId('material-card')).toBeNull();
  });

  test('eğitmen: görüntülenme sayısı, taslak rozeti, yayınlama ve konu sıralama', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(services, 'getCourseTopics').mockResolvedValue({
      items: [topic(1, 'Hafta 1', 0), topic(2, 'Hafta 2', 1)],
    });
    vi.spyOn(services, 'getCourseMaterials').mockResolvedValue({
      items: [
        mat(10, 'Slayt', { topicId: 1, viewCount: 12, studentCount: 30 }),
        mat(11, 'Taslak not', { topicId: 2, isPublished: false, publishedAt: null, viewCount: 0, studentCount: 30 }),
      ],
    });
    const update = vi.spyOn(services, 'updateMaterial').mockResolvedValue({ material: {} });
    const updateTopic = vi.spyOn(services, 'updateTopic').mockResolvedValue({ topic: {} });

    renderIt({ isInstructor: true, assignments: [] });

    const cards = await screen.findAllByTestId('material-card');
    expect(within(cards[0]).getByTestId('material-view-count')).toHaveTextContent('12/30 öğrenci açtı');
    expect(within(cards[1]).getByTestId('material-draft')).toHaveTextContent('Taslak');
    expect(within(cards[1]).queryByTestId('material-view-count')).toBeNull();

    fireEvent.click(within(cards[1]).getByTestId('material-publish'));
    await waitFor(() => expect(update).toHaveBeenCalledWith(11, { isPublished: true }));

    // İlk konu yukarı taşınamaz; ikinci konu yukarı → position 0
    const ups = screen.getAllByLabelText('Konuyu yukarı taşı');
    expect(ups[0]).toBeDisabled();
    fireEvent.click(ups[1]);
    await waitFor(() => expect(updateTopic).toHaveBeenCalledWith(2, { position: 0 }));
  });

  test('eğitmen: konu ekler ve geçersiz bağlantıyı reddederek materyal oluşturur', async () => {
    vi.spyOn(services, 'getCourseTopics').mockResolvedValue({ items: [topic(1, 'Hafta 1', 0)] });
    vi.spyOn(services, 'getCourseMaterials').mockResolvedValue({ items: [] });
    const createTopic = vi.spyOn(services, 'createTopic').mockResolvedValue({ topic: topic(2, 'Hafta 2', 1) });
    const create = vi.spyOn(services, 'createMaterial').mockResolvedValue({ material: mat(20, 'Video') });

    renderIt({ isInstructor: true, assignments: [] });
    await screen.findByText('Hafta 1');

    fireEvent.change(screen.getByLabelText('Yeni konu başlığı'), { target: { value: ' Hafta 2 ' } });
    fireEvent.click(screen.getByRole('button', { name: /Konu Ekle/ }));
    await waitFor(() => expect(createTopic).toHaveBeenCalledWith(7, 'Hafta 2'));

    fireEvent.click(screen.getByTestId('add-material'));
    const form = await screen.findByTestId('material-form');
    fireEvent.change(within(form).getByLabelText('Başlık'), { target: { value: 'Video' } });
    fireEvent.change(within(form).getByLabelText(/Bağlantılar/), { target: { value: 'javascript:alert(1)' } });
    fireEvent.click(within(form).getByTestId('material-submit'));
    expect(create).not.toHaveBeenCalled();

    fireEvent.change(within(form).getByLabelText(/Bağlantılar/), {
      target: { value: 'https://example.com/a\n\nhttp://example.org/b ' },
    });
    fireEvent.click(within(form).getByLabelText(/Hemen yayınla/));
    fireEvent.click(within(form).getByTestId('material-submit'));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(7, {
        title: 'Video',
        description: '',
        links: ['https://example.com/a', 'http://example.org/b'],
        topicId: 1,
        isPublished: true,
      }),
    );
  });
});
