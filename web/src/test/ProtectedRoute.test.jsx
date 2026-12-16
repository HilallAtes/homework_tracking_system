import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ProtectedRoute from '../components/ProtectedRoute';
import { AuthProvider } from '../context/AuthContext';
import { TOKEN_KEY, USER_KEY } from '../api/client';

vi.mock('../api/client', async (orig) => {
  const mod = await orig();
  return { ...mod, services: { ...mod.services, me: vi.fn(() => new Promise(() => {})) } };
});

const login = (role) => {
  localStorage.setItem(TOKEN_KEY, 't');
  localStorage.setItem(USER_KEY, JSON.stringify({ id: 1, fullName: 'Test', email: 't@x', role }));
};

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<p>giriş sayfası</p>} />
          <Route path="/courses" element={<p>dersler</p>} />
          <Route path="/dashboard" element={<p>pano</p>} />
          <Route element={<ProtectedRoute roles={['instructor']} />}>
            <Route path="/grading" element={<p>notlandırma</p>} />
          </Route>
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );

describe('ProtectedRoute (rol bazlı rota)', () => {
  afterEach(() => localStorage.clear());

  test('oturum yoksa /login sayfasına yönlendirir', () => {
    renderAt('/grading');
    expect(screen.getByText('giriş sayfası')).toBeInTheDocument();
  });

  test('rol uymuyorsa 403 sayfası, sayfa içeriği gösterilmez', () => {
    login('student');
    renderAt('/grading');
    expect(screen.getByTestId('forbidden')).toHaveTextContent('403');
    expect(screen.queryByText('notlandırma')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ana sayfaya dön' })).toHaveAttribute('href', '/courses');
  });

  test('rol uyuyorsa sayfayı gösterir', () => {
    login('instructor');
    renderAt('/grading');
    expect(screen.getByText('notlandırma')).toBeInTheDocument();
  });
});
