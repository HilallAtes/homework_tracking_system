import { fireEvent, render, screen, within } from '@testing-library/react';
import CourseInsights from '../components/CourseInsights';
import { services } from '../api/client';

const ARTICLES = {
  topic: 'cyber security',
  sources: ['Crossref'],
  fetchedAt: '2026-12-18T10:00:00Z',
  stale: false,
  unavailable: false,
  items: [
    {
      id: 'doi:10.1/x',
      title: 'Intrusion Detection Survey',
      authors: ['Ada Lovelace', 'Alan Turing', 'C', 'D'],
      moreAuthors: 2,
      venue: 'Computers & Security',
      year: 2024,
      citations: 42,
      url: 'https://doi.org/10.1/x',
      source: 'Crossref',
    },
  ],
};

const DEVELOPMENTS = {
  topic: 'cyber security',
  kind: 'security',
  sources: ['CISA KEV', 'arXiv'],
  fetchedAt: '2026-12-18T10:00:00Z',
  stale: true,
  unavailable: false,
  items: [
    {
      id: 'cve:CVE-2026-9999',
      title: 'Acme Gateway RCE',
      cve: 'CVE-2026-9999',
      summary: 'Remote code execution.',
      publishedAt: '2026-12-17',
      ransomware: true,
      url: 'https://nvd.nist.gov/vuln/detail/CVE-2026-9999',
      source: 'CISA KEV',
    },
  ],
};

afterEach(() => vi.restoreAllMocks());

describe('CourseInsights (kaynak önerileri ve gelişmeler)', () => {
  test('makaleleri ve güvenlik gelişmelerini dış bağlantıyla gösterir', async () => {
    vi.spyOn(services, 'getCourseArticles').mockResolvedValue(ARTICLES);
    vi.spyOn(services, 'getCourseDevelopments').mockResolvedValue(DEVELOPMENTS);
    render(<CourseInsights courseId={7} />);

    const article = await screen.findByTestId('article-item');
    expect(article).toHaveTextContent('Intrusion Detection Survey');
    expect(article).toHaveTextContent('ve 2 diğer');
    expect(article).toHaveTextContent('42 atıf');
    const link = within(article).getByRole('link');
    expect(link).toHaveAttribute('href', 'https://doi.org/10.1/x');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    const dev = await screen.findByTestId('development-item');
    expect(dev).toHaveTextContent('CVE-2026-9999');
    expect(dev).toHaveTextContent('Fidye yazılımında kullanıldı');
    expect(screen.getByText('Güncel güvenlik gelişmeleri')).toBeInTheDocument();
    expect(screen.getByText(/son kaydedilen liste/)).toBeInTheDocument();
    expect(services.getCourseArticles).toHaveBeenCalledWith(7);
  });

  test('kaynak kapalıysa uyarı gösterir, yenile tekrar ister', async () => {
    vi.spyOn(services, 'getCourseArticles').mockResolvedValue({ ...ARTICLES, items: [], unavailable: true });
    vi.spyOn(services, 'getCourseDevelopments').mockResolvedValue({
      ...DEVELOPMENTS,
      kind: 'research',
      items: [],
      stale: false,
    });
    render(<CourseInsights courseId={3} />);

    expect(await within(screen.getByTestId('course-articles')).findByText(/ulaşılamıyor/)).toBeInTheDocument();
    expect(await screen.findByText('Şu an gösterilecek gelişme yok.')).toBeInTheDocument();
    expect(screen.getByText('Alandaki son çalışmalar')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Kaynak önerileri yenile'));
    await screen.findByText(/ulaşılamıyor/);
    expect(services.getCourseArticles).toHaveBeenCalledTimes(2);
  });
});
