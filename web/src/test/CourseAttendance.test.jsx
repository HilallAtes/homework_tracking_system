import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CourseAttendance from '../components/CourseAttendance';
import { services } from '../api/client';

const listItem = (over = {}) => ({
  id: 4,
  courseId: 7,
  startsAt: '2026-12-10T07:00:00.000Z',
  title: '3. Hafta Ders',
  checkinOpen: false,
  checkinExpiresAt: null,
  counts: { present: 0, late: 0, absent: 0, excused: 0, unmarked: 2 },
  studentCount: 2,
  ...over,
});

const rec = (id, fullName, status = null, over = {}) => ({
  student: { id, fullName, email: `${fullName.toLowerCase()}@ogr.edu.tr` },
  status,
  note: '',
  markedAt: null,
  selfCheckin: false,
  ...over,
});

const detail = (records) => ({
  session: { ...listItem(), records },
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('CourseAttendance (Yoklama)', () => {
  test('eğitmen: oturumu açar, "Hepsini Var" sonrası birini Geç yapar ve kaydeder', async () => {
    vi.spyOn(services, 'getAttendanceSessions').mockResolvedValue({ items: [listItem()] });
    vi.spyOn(services, 'getAttendanceSession').mockResolvedValue(detail([rec(5, 'Ali'), rec(6, 'Veli')]));
    const save = vi
      .spyOn(services, 'saveAttendanceRecords')
      .mockResolvedValue(detail([rec(5, 'Ali', 'present'), rec(6, 'Veli', 'late', { note: 'Trafik' })]));

    render(<CourseAttendance courseId={7} courseCode="CEN317" isInstructor />);

    const row = await screen.findByTestId('attendance-session');
    expect(row).toHaveTextContent('3. Hafta Ders');
    expect(row).toHaveTextContent('İşaretlenmedi 2');
    fireEvent.click(within(row).getByTestId('take-attendance'));

    await screen.findAllByTestId('attendance-row');
    expect(screen.getByTestId('save-attendance')).toBeDisabled();
    fireEvent.click(screen.getByTestId('mark-all-present'));
    expect(screen.getByLabelText('Ali: Var')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByLabelText('Veli: Geç'));
    expect(screen.getByLabelText('Veli: Var')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.change(screen.getByLabelText('Veli notu'), { target: { value: 'Trafik' } });
    fireEvent.click(screen.getByTestId('save-attendance'));

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(4, [
        { studentId: 5, status: 'present', note: '' },
        { studentId: 6, status: 'late', note: 'Trafik' },
      ]),
    );
  });

  test('eğitmen: kodla yoklama açınca büyük kod ve geri sayım görünür, kapatılabilir', async () => {
    vi.spyOn(services, 'getAttendanceSessions').mockResolvedValue({ items: [listItem()] });
    vi.spyOn(services, 'getAttendanceSession').mockResolvedValue(detail([rec(5, 'Ali')]));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const open = vi.spyOn(services, 'openAttendanceCheckin').mockResolvedValue({ code: 'K7PQ2M', expiresAt });
    const update = vi.spyOn(services, 'updateAttendanceSession').mockResolvedValue(detail([rec(5, 'Ali')]));

    render(<CourseAttendance courseId={7} courseCode="CEN317" isInstructor />);
    fireEvent.click(await screen.findByTestId('take-attendance'));
    fireEvent.click(await screen.findByTestId('open-checkin'));

    expect(await screen.findByTestId('checkin-code')).toHaveTextContent('K7PQ2M');
    expect(open).toHaveBeenCalledWith(4, 10);
    expect(screen.getByTestId('checkin-remaining').textContent).toMatch(/^(10:00|09:5\d)$/);

    fireEvent.click(screen.getByTestId('close-checkin'));
    await waitFor(() => expect(update).toHaveBeenCalledWith(4, { closeCheckin: true }));
    await waitFor(() => expect(screen.queryByTestId('checkin-panel')).toBeNull());
  });

  test('eğitmen: CSV raporu indirir ve yeni oturum oluşturur', async () => {
    vi.spyOn(services, 'getAttendanceSessions').mockResolvedValue({ items: [] });
    const dl = vi.spyOn(services, 'downloadAttendanceReport').mockResolvedValue();
    const create = vi.spyOn(services, 'createAttendanceSession').mockResolvedValue(detail([]));
    vi.spyOn(services, 'getAttendanceSession').mockResolvedValue(detail([]));

    render(<CourseAttendance courseId={7} courseCode="CEN317" isInstructor />);
    expect(await screen.findByText('Henüz yoklama oturumu yok.')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('attendance-csv'));
    expect(dl).toHaveBeenCalledWith(7, 'CEN317');

    fireEvent.click(screen.getByTestId('new-attendance-session'));
    fireEvent.change(screen.getByLabelText('Tarih ve saat'), { target: { value: '2026-12-10T10:00' } });
    fireEvent.change(screen.getByLabelText('Başlık (isteğe bağlı)'), { target: { value: ' Lab ' } });
    fireEvent.click(screen.getByTestId('create-attendance-session'));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(7, { startsAt: new Date('2026-12-10T10:00').toISOString(), title: 'Lab' }),
    );
  });

  test('öğrenci: oranı ve geçmişi görür, açık yoklamaya kodla katılır', async () => {
    const me = {
      courseId: 7,
      summary: { present: 1, late: 1, absent: 1, excused: 0, unmarked: 1, rate: 66.67 },
      checkinOpen: true,
      items: [
        {
          session: listItem({ id: 9, title: 'Gelecek', startsAt: '2099-01-01T07:00:00.000Z' }),
          status: null,
          note: '',
        },
        { session: listItem({ id: 4 }), status: 'late', note: '10 dk geç' },
        { session: listItem({ id: 3, title: '' }), status: null, note: '' },
      ],
    };
    vi.spyOn(services, 'getMyAttendance').mockResolvedValue(me);
    const checkIn = vi
      .spyOn(services, 'attendanceCheckIn')
      .mockResolvedValue({ session: listItem(), status: 'present', markedAt: '2026-12-10T07:05:00.000Z' });

    render(<CourseAttendance courseId={7} courseCode="CEN317" isInstructor={false} />);

    expect(await screen.findByTestId('attendance-rate')).toHaveTextContent('%66,67');
    const items = within(screen.getByTestId('my-attendance')).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Henüz başlamadı');
    expect(items[1]).toHaveTextContent('Geç');
    expect(items[1]).toHaveTextContent('10 dk geç');
    expect(items[2]).toHaveTextContent('İşaretlenmedi');
    expect(screen.queryByTestId('new-attendance-session')).toBeNull();

    fireEvent.change(screen.getByLabelText('Yoklama kodu'), { target: { value: ' k7pq2m ' } });
    await act(async () => {
      fireEvent.click(screen.getByText('Yoklamaya katıl'));
    });
    expect(checkIn).toHaveBeenCalledWith(7, 'k7pq2m');
  });

  test('öğrenci: açık yoklama yoksa kod kutusu gösterilmez', async () => {
    vi.spyOn(services, 'getMyAttendance').mockResolvedValue({
      courseId: 7,
      summary: { present: 0, late: 0, absent: 0, excused: 0, unmarked: 0, rate: null },
      checkinOpen: false,
      items: [],
    });
    render(<CourseAttendance courseId={7} courseCode="CEN317" isInstructor={false} />);
    expect(await screen.findByText('Bu derste henüz yoklama alınmadı.')).toBeInTheDocument();
    expect(screen.getByTestId('attendance-rate')).toHaveTextContent('—');
    expect(screen.queryByTestId('checkin-form')).toBeNull();
  });
});
