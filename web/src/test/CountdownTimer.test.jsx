import { act, render, screen } from '@testing-library/react';
import CountdownTimer from '../components/CountdownTimer';

const NOW = new Date('2026-11-01T12:00:00.000Z').getTime();

describe('CountdownTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  test('kalan süreyi gün/saat/dakika/saniye olarak gösterir', () => {
    const deadline = new Date(NOW + (26 * 3600 + 5 * 60 + 7) * 1000).toISOString();
    render(<CountdownTimer deadline={deadline} />);
    const box = screen.getByTestId('countdown');
    expect(box).toHaveTextContent('01Gün');
    expect(box).toHaveTextContent('02Saat');
    expect(box).toHaveTextContent('05Dakika');
    expect(box).toHaveTextContent('07Saniye');
  });

  test('süre dolunca kilitlenir ve onStatusChange(true) çağrılır', () => {
    const onStatusChange = vi.fn();
    render(<CountdownTimer deadline={new Date(NOW + 2000).toISOString()} onStatusChange={onStatusChange} />);
    expect(onStatusChange).toHaveBeenLastCalledWith(false);
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByTestId('countdown-expired')).toBeInTheDocument();
    expect(onStatusChange).toHaveBeenLastCalledWith(true);
  });

  test('istemci saati değil sunucu saati farkı (serverOffset) esas alınır', () => {
    // İstemci saati 1 saat geride; sunucuya göre süre zaten dolmuş
    render(<CountdownTimer deadline={new Date(NOW + 30 * 60e3).toISOString()} serverOffset={3600e3} />);
    expect(screen.getByTestId('countdown-expired')).toBeInTheDocument();
  });

  test('ek süre varsa hedef ek sürenin bitişidir', () => {
    const onStatusChange = vi.fn();
    render(
      <CountdownTimer
        deadline={new Date(NOW - 1000).toISOString()}
        extensionUntil={new Date(NOW + 3600e3).toISOString()}
        extensionLabel="Ek süre kullanılıyor"
        onStatusChange={onStatusChange}
      />,
    );
    expect(screen.getByText('Ek süre kullanılıyor')).toBeInTheDocument();
    expect(onStatusChange).toHaveBeenLastCalledWith(false);
  });
});
