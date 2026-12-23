import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Badges from '../pages/Badges';
import CourseBadges from '../components/CourseBadges';
import Sidebar from '../components/Sidebar';
import { services } from '../api/client';

const auth = vi.hoisted(() => ({ role: 'student' }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: auth.role }) }));

const badge = (over = {}) => ({
  id: 1,
  courseId: null,
  code: 'early_bird',
  isSystem: true,
  name: 'Erken Kuş',
  description: 'Erken teslim',
  icon: 'sunrise',
  color: 'amber',
  createdAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

const award = (id, fullName, over = {}) => ({
  student: { id, fullName },
  awardedAt: '2026-12-10T09:00:00.000Z',
  awardedBy: null,
  note: '',
  ...over,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Rozetlerim sayfası', () => {
  test('kazanılan ve kilitli rozetleri ilerlemeyle gösterir', async () => {
    vi.spyOn(services, 'getMyBadges').mockResolvedValue({
      earned: [
        {
          badge: badge({ id: 9, courseId: 7, code: null, isSystem: false, name: 'Haftanın Yıldızı', icon: 'trophy' }),
          course: { id: 7, code: 'BM101', name: 'Programlama' },
          awardedAt: '2026-12-10T09:00:00.000Z',
          awardedBy: { id: 2, fullName: 'Ayşe Hoca' },
          note: 'Harika sunum',
        },
      ],
      locked: [
        {
          badge: badge(),
          progress: { current: 2, target: 3, hint: '2/3 ödev erken teslim edildi', course: { id: 7, code: 'BM101' } },
        },
        { badge: badge({ id: 2, code: 'peer_helper', name: 'Akran Destekçisi' }), progress: null },
      ],
    });

    render(
      <MemoryRouter>
        <Badges />
      </MemoryRouter>,
    );

    const earned = await screen.findByTestId('earned-badge');
    expect(earned).toHaveTextContent('Haftanın Yıldızı');
    expect(earned).toHaveTextContent('BM101');
    expect(earned).toHaveTextContent('Ayşe Hoca');
    expect(earned).toHaveTextContent('Harika sunum');

    const locked = screen.getAllByTestId('locked-badge');
    expect(locked).toHaveLength(2);
    expect(locked[0]).toHaveTextContent('2/3 ödev erken teslim edildi');
    expect(within(locked[0]).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
    expect(within(locked[1]).queryByRole('progressbar')).toBeNull();
  });

  test('öğrenci menüsünde Rozetlerim bağlantısı var', () => {
    auth.role = 'student';
    render(
      <MemoryRouter>
        <Sidebar open onClose={() => {}} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('nav-badges')).toHaveTextContent('Rozetlerim');
  });
});

describe('CourseBadges (ders rozetleri)', () => {
  const students = [
    { id: 5, fullName: 'Ali', email: 'ali@ogr.edu.tr' },
    { id: 6, fullName: 'Veli', email: 'veli@ogr.edu.tr' },
  ];

  test('eğitmen: rozet oluşturur ve işaret listesiyle öğrenciye verir', async () => {
    const courseBadge = badge({
      id: 9,
      courseId: 7,
      code: null,
      isSystem: false,
      name: 'Takım Oyuncusu',
      icon: 'handshake',
    });
    const get = vi
      .spyOn(services, 'getCourseBadges')
      .mockResolvedValueOnce({ items: [{ ...badge(), awardCount: 1, awards: [award(6, 'Veli')] }] })
      .mockResolvedValueOnce({
        items: [
          { ...badge(), awardCount: 1, awards: [award(6, 'Veli')] },
          { ...courseBadge, awardCount: 0, awards: [] },
        ],
      })
      .mockResolvedValue({
        items: [
          { ...badge(), awardCount: 1, awards: [award(6, 'Veli')] },
          { ...courseBadge, awardCount: 1, awards: [award(5, 'Ali', { note: 'Süper' })] },
        ],
      });
    const create = vi.spyOn(services, 'createCourseBadge').mockResolvedValue({ badge: courseBadge });
    const give = vi
      .spyOn(services, 'awardBadge')
      .mockResolvedValue({ awardedStudentIds: [5], alreadyAwardedStudentIds: [], awards: [] });

    render(<CourseBadges courseId={7} isInstructor students={students} />);

    // Sistem rozeti ve kazananlar görünür
    const sys = await screen.findByTestId('course-badge');
    expect(sys).toHaveTextContent('Erken Kuş');
    expect(sys).toHaveTextContent('1 öğrenci');
    expect(sys).toHaveTextContent('Veli');

    fireEvent.click(screen.getByTestId('new-badge'));
    fireEvent.change(screen.getByLabelText('Rozet adı'), { target: { value: '  Takım Oyuncusu ' } });
    fireEvent.click(screen.getByLabelText('Simge: handshake'));
    fireEvent.click(screen.getByLabelText('Renk: Pembe'));
    fireEvent.click(screen.getByTestId('save-badge'));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(7, {
        name: 'Takım Oyuncusu',
        description: '',
        icon: 'handshake',
        color: 'rose',
      }),
    );

    const card = (await screen.findByText('Takım Oyuncusu')).closest('[data-testid="course-badge"]');
    fireEvent.click(within(card).getByTestId('award-badge'));
    const panel = await screen.findByTestId('award-panel');
    expect(within(panel).getByTestId('confirm-award')).toBeDisabled();
    fireEvent.click(within(panel).getByLabelText('Ali seç'));
    fireEvent.change(within(panel).getByLabelText('Rozet notu'), { target: { value: 'Süper' } });
    fireEvent.click(within(panel).getByTestId('confirm-award'));
    await waitFor(() => expect(give).toHaveBeenCalledWith(9, [5], 'Süper'));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByTestId('award-panel')).toBeNull());
    expect(screen.getByLabelText('Ali rozetini geri al')).toBeInTheDocument();
  });

  test('öğrenci: kazandığı rozet işaretli, diğerleri kilitli; düzenleme düğmeleri yok', async () => {
    vi.spyOn(services, 'getCourseBadges').mockResolvedValue({
      items: [
        { ...badge(), awardCount: 1, awards: [award(5, 'Ali')] },
        { ...badge({ id: 2, code: 'peer_helper', name: 'Akran Destekçisi' }), awardCount: 0, awards: [] },
      ],
    });
    render(<CourseBadges courseId={7} isInstructor={false} />);

    const cards = await screen.findAllByTestId('course-badge');
    expect(cards[0]).toHaveTextContent('Kazandınız');
    expect(cards[1]).not.toHaveTextContent('Kazandınız');
    expect(screen.queryByTestId('new-badge')).toBeNull();
    expect(screen.queryByTestId('award-badge')).toBeNull();
    expect(screen.getByText('Bu derste henüz ders rozeti yok.')).toBeInTheDocument();
  });
});
