import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CourseAnnouncements from '../components/CourseAnnouncements';
import { services } from '../api/client';

const ann = (id, title, over = {}) => ({
  id,
  courseId: 7,
  title,
  body: `${title} metni`,
  isPinned: false,
  author: { id: 2, fullName: 'Dr. Ayşe Demir' },
  commentCount: 0,
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
  ...over,
});

afterEach(() => vi.restoreAllMocks());

describe('CourseAnnouncements (Duyurular)', () => {
  test('öğrenci: sabitlenmiş rozetini gösterir, yazma formu yoktur; yorum yazar ve kendi yorumunu silebilir', async () => {
    vi.spyOn(services, 'getCourseAnnouncements').mockResolvedValue({
      items: [ann(1, 'Vize tarihi', { isPinned: true, commentCount: 2 }), ann(2, 'Ders iptal')],
    });
    const comments = {
      items: [
        {
          id: 10,
          announcementId: 1,
          body: 'Hangi salon?',
          author: { id: 5, fullName: 'Ali', role: 'student' },
          createdAt: '2026-12-10T11:00:00.000Z',
        },
        {
          id: 11,
          announcementId: 1,
          body: 'B101',
          author: { id: 2, fullName: 'Dr. Ayşe Demir', role: 'instructor' },
          createdAt: '2026-12-10T12:00:00.000Z',
        },
      ],
    };
    vi.spyOn(services, 'getAnnouncementComments').mockResolvedValue(comments);
    const add = vi.spyOn(services, 'addAnnouncementComment').mockResolvedValue({ comment: {} });

    render(<CourseAnnouncements courseId={7} isInstructor={false} userId={5} />);

    const items = await screen.findAllByTestId('announcement-item');
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByTestId('announcement-pinned')).toHaveTextContent('Sabitlendi');
    expect(within(items[1]).queryByTestId('announcement-pinned')).toBeNull();
    expect(screen.queryByTestId('new-announcement')).toBeNull();
    expect(screen.queryByLabelText('Duyuruyu sil')).toBeNull();
    expect(services.getCourseAnnouncements).toHaveBeenCalledWith(7);

    fireEvent.click(within(items[0]).getByTestId('toggle-comments'));
    const list = await screen.findAllByTestId('announcement-comment');
    expect(list).toHaveLength(2);
    // Yalnızca kendi yorumunda sil düğmesi
    expect(within(list[0]).getByLabelText('Yorumu sil')).toBeInTheDocument();
    expect(within(list[1]).queryByLabelText('Yorumu sil')).toBeNull();
    expect(list[1]).toHaveTextContent('(Eğitmen)');

    fireEvent.change(screen.getByLabelText('Yorum yaz'), { target: { value: '  Teşekkürler  ' } });
    fireEvent.click(screen.getByLabelText('Yorumu gönder'));
    await waitFor(() => expect(add).toHaveBeenCalledWith(1, 'Teşekkürler'));
  });

  test('eğitmen: duyuru paylaşır ve liste yenilenir', async () => {
    const get = vi
      .spyOn(services, 'getCourseAnnouncements')
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValueOnce({ items: [ann(3, 'Proje teslimi', { isPinned: true })] });
    const create = vi
      .spyOn(services, 'createAnnouncement')
      .mockResolvedValue({ announcement: ann(3, 'Proje teslimi') });

    render(<CourseAnnouncements courseId={7} isInstructor userId={2} />);
    expect(await screen.findByText('Bu derste henüz duyuru yok.')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('new-announcement'));
    fireEvent.change(screen.getByLabelText('Başlık'), { target: { value: 'Proje teslimi' } });
    fireEvent.change(screen.getByLabelText('Duyuru'), { target: { value: 'Cuma 23:59' } });
    fireEvent.click(screen.getByLabelText('Başa sabitle'));
    fireEvent.click(screen.getByTestId('announcement-submit'));

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(7, { title: 'Proje teslimi', body: 'Cuma 23:59', isPinned: true }),
    );
    const item = await screen.findByTestId('announcement-item');
    expect(item).toHaveTextContent('Proje teslimi');
    expect(within(item).getByLabelText('Duyuruyu sil')).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
  });
});
