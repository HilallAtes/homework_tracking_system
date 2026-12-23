import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Calendar from '../pages/Calendar';
import CalendarFeedCard from '../components/CalendarFeedCard';
import { services } from '../api/client';
import { buildMonthGrid, dayKey, eventLink } from '../lib/calendar';

const auth = vi.hoisted(() => ({ role: 'student' }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: auth.role }) }));

const DAY = 24 * 3600e3;
const at = (days) => {
  const d = new Date(Date.now() + days * DAY);
  d.setHours(12, 0, 0, 0);
  return d.toISOString();
};

const ev = (id, title, days, over = {}) => ({
  id: `due-${id}`,
  type: 'due',
  at: at(days),
  assignmentId: id,
  courseId: 7,
  courseCode: 'BM101',
  courseName: 'Programlama',
  title,
  dueAt: at(days),
  isPublished: true,
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <Calendar />
    </MemoryRouter>,
  );

afterEach(() => vi.restoreAllMocks());

describe('takvim yardımcıları', () => {
  test('ay ızgarası pazartesi başlar, 42 gün ve ayın tüm günlerini içerir', () => {
    const grid = buildMonthGrid(new Date(2026, 11, 1)); // Aralık 2026: 1'i salı
    expect(grid).toHaveLength(42);
    expect(grid[0].getDay()).toBe(1);
    expect(dayKey(grid[0])).toBe('2026-11-30');
    expect(grid.map(dayKey)).toContain('2026-12-31');
  });

  test('eventLink rol ve yayın durumuna göre', () => {
    expect(eventLink({ assignmentId: 3, courseId: 7 }, 'student')).toBe('/assignments/3');
    expect(eventLink({ assignmentId: 3, courseId: 7, isPublished: true }, 'instructor')).toBe('/grading/3');
    expect(eventLink({ assignmentId: 3, courseId: 7, isPublished: false }, 'instructor')).toBe('/courses/7');
  });
});

describe('Calendar sayfası', () => {
  beforeEach(() => {
    vi.spyOn(services, 'getCalendarFeedToken').mockResolvedValue({ active: false, createdAt: null, lastUsedAt: null });
  });

  test('öğrenci: olaylar ilgili günde, yaklaşanlarda durum rozetiyle görünür; ay değiştirince yeniden yükler', async () => {
    auth.role = 'student';
    const items = [
      ev(1, 'Proje raporu', 0, { status: 'pending', isExtended: true }),
      ev(2, 'Lab 3', 0, { status: 'submitted' }),
      ev(3, 'Eski ödev', -1, { status: 'overdue' }),
    ];
    const get = vi.spyOn(services, 'getCalendar').mockResolvedValue({ items });

    renderPage();

    const cell = await screen.findByTestId(`calendar-day-${dayKey(new Date())}`);
    const links = within(cell).getAllByTestId('calendar-event');
    expect(links[0]).toHaveTextContent('Proje raporu');
    expect(links[0]).toHaveAttribute('href', '/assignments/1');

    const upcoming = screen.getByTestId('calendar-upcoming');
    await waitFor(() => expect(within(upcoming).getAllByTestId('upcoming-item')).toHaveLength(3));
    expect(within(upcoming).getByText('Bekliyor')).toBeInTheDocument();
    expect(within(upcoming).getByText('Teslim edildi')).toBeInTheDocument();
    expect(within(upcoming).getByText('Gecikti')).toBeInTheDocument();
    expect(within(upcoming).getByText('Ek süre')).toBeInTheDocument();

    const calls = get.mock.calls.length;
    fireEvent.click(screen.getByTestId('calendar-next'));
    await waitFor(() => expect(get.mock.calls.length).toBe(calls + 1));
    const [from, to] = get.mock.calls.at(-1);
    expect(new Date(to) - new Date(from)).toBe(42 * DAY);
  });

  test('eğitmen: taslak derse, yayındaki notlandırmaya gider; zamanlanmış yayın ayrı rozet', async () => {
    auth.role = 'instructor';
    vi.spyOn(services, 'getCalendar').mockResolvedValue({
      items: [
        ev(5, 'Taslak ödev', 0, { isPublished: false }),
        ev(6, 'Yayındaki ödev', 0, { submittedCount: 3, studentCount: 10 }),
        ev(5, 'Taslak ödev', 0, { id: 'publish-5', type: 'publish', isPublished: false }),
      ],
    });

    renderPage();

    const cell = await screen.findByTestId(`calendar-day-${dayKey(new Date())}`);
    const links = within(cell).getAllByTestId('calendar-event');
    expect(links.find((l) => l.textContent.includes('Yayındaki'))).toHaveAttribute('href', '/grading/6');
    expect(links.find((l) => l.textContent.includes('Yayın: Taslak'))).toHaveAttribute('href', '/courses/7');
    const upcoming = screen.getByTestId('calendar-upcoming');
    await waitFor(() => expect(within(upcoming).getByText('3/10 teslim')).toBeInTheDocument());
    expect(within(upcoming).getByText('Taslak')).toBeInTheDocument();
  });
});

describe('CalendarFeedCard', () => {
  test('bağlantı oluşturur, gösterir ve kopyalar; .ics indirir', async () => {
    vi.spyOn(services, 'getCalendarFeedToken').mockResolvedValue({ active: false, createdAt: null, lastUsedAt: null });
    const path = `/api/calendar/feed/${'a'.repeat(64)}.ics`;
    const rotate = vi
      .spyOn(services, 'rotateCalendarFeedToken')
      .mockResolvedValue({ url: `http://x${path}`, path, createdAt: new Date().toISOString() });
    const download = vi.spyOn(services, 'downloadCalendar').mockResolvedValue();
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    render(<CalendarFeedCard />);
    const btn = screen.getByTestId('calendar-feed-rotate');
    await waitFor(() => expect(btn).not.toBeDisabled());
    expect(btn).toHaveTextContent('Abonelik bağlantısı oluştur');
    fireEvent.click(btn);

    const input = await screen.findByTestId('calendar-feed-url');
    expect(rotate).toHaveBeenCalled();
    expect(input).toHaveValue(`${window.location.origin}${path}`);
    expect(
      screen
        .getByText(/Takvim uygulamasında aç/)
        .closest('a')
        .getAttribute('href'),
    ).toMatch(/^webcal:/);

    fireEvent.click(screen.getByTestId('calendar-feed-copy'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}${path}`));

    fireEvent.click(screen.getByTestId('calendar-download'));
    expect(download).toHaveBeenCalled();
  });

  test('etkin bağlantıda yenileme onay ister; kapatma bağlantıyı siler', async () => {
    vi.spyOn(services, 'getCalendarFeedToken').mockResolvedValue({
      active: true,
      createdAt: '2026-12-01T10:00:00.000Z',
      lastUsedAt: null,
    });
    const rotate = vi.spyOn(services, 'rotateCalendarFeedToken');
    const revoke = vi.spyOn(services, 'revokeCalendarFeedToken').mockResolvedValue({});
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);

    render(<CalendarFeedCard />);
    expect(await screen.findByTestId('calendar-feed-active')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('calendar-feed-rotate'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(rotate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('calendar-feed-revoke'));
    await waitFor(() => expect(revoke).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId('calendar-feed-active')).toBeNull());
  });
});
