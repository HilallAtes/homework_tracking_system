import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { AuthProvider, homeFor, useAuth } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import Navbar from './components/Navbar';
import Sidebar from './components/Sidebar';
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import AdminUsers from './pages/AdminUsers';
import Courses from './pages/Courses';
import CourseCatalog from './pages/CourseCatalog';
import CourseDetail from './pages/CourseDetail';
import Notifications from './pages/Notifications';
import AssignmentDetail from './pages/AssignmentDetail';
import TeacherGrading from './pages/TeacherGrading';
import TeacherDashboard from './pages/TeacherDashboard';
import StudentReport from './pages/StudentReport';
import Calendar from './pages/Calendar';
import Badges from './pages/Badges';

/* Global bildirimler (client.js → 'app:toast' olayı; 413/415 hataları dahil) */
function Toaster() {
  const [toasts, setToasts] = useState([]);

  useEffect(() => {
    const onToast = (e) => {
      const id = Date.now() + Math.random();
      setToasts((t) => [...t.slice(-3), { id, ...e.detail }]);
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
    };
    window.addEventListener('app:toast', onToast);
    return () => window.removeEventListener('app:toast', onToast);
  }, []);

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          data-testid={`toast-${t.type}`}
          className={`pointer-events-auto flex items-start gap-2 rounded-lg border px-3 py-2 text-sm shadow-lg ${
            t.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
          }`}
        >
          {t.type === 'error' ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span className="flex-1">{t.message}</span>
          <button type="button" onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))} aria-label="Kapat">
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

/* Giriş yapmış kullanıcıyı login/register'dan uzaklaştırır */
function GuestOnly({ children }) {
  const { isAuthenticated, user } = useAuth();
  const location = useLocation();
  if (isAuthenticated) {
    // Token süresi dolup girişe düşen kullanıcı kaldığı sayfaya (sorgu parametreleriyle) döner
    const from = location.state?.from;
    const back = from ? `${from.pathname}${from.search || ''}${from.hash || ''}` : homeFor(user.role);
    return <Navigate to={back} replace />;
  }
  return children;
}

function RootRedirect() {
  const { isAuthenticated, user } = useAuth();
  return <Navigate to={isAuthenticated ? homeFor(user.role) : '/login'} replace />;
}

function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  return (
    <div className="flex min-h-screen flex-col">
      <Navbar onMenuClick={() => setSidebarOpen(true)} />
      <div className="flex flex-1">
        <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Toaster />
        <Routes>
          <Route
            path="/login"
            element={
              <GuestOnly>
                <Login />
              </GuestOnly>
            }
          />
          <Route
            path="/register"
            element={
              <GuestOnly>
                <Register />
              </GuestOnly>
            }
          />
          <Route
            path="/forgot-password"
            element={
              <GuestOnly>
                <ForgotPassword />
              </GuestOnly>
            }
          />
          {/* E-postadaki bağlantı oturum açıkken de çalışır; başarıda oturum kapanır */}
          <Route path="/reset-password" element={<ResetPassword />} />

          {/* Giriş gerektiren alan */}
          <Route
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          >
            {/* Tüm roller */}
            <Route path="/courses" element={<Courses />} />
            <Route path="/courses/:id" element={<CourseDetail />} />
            <Route path="/notifications" element={<Notifications />} />

            {/* Öğrenci ve eğitmen */}
            <Route element={<ProtectedRoute roles={['student', 'instructor']} />}>
              <Route path="/calendar" element={<Calendar />} />
            </Route>

            {/* Sadece öğrenci */}
            <Route element={<ProtectedRoute roles={['student']} />}>
              <Route path="/assignments/:id" element={<AssignmentDetail />} />
              <Route path="/report" element={<StudentReport />} />
              <Route path="/catalog" element={<CourseCatalog />} />
              <Route path="/badges" element={<Badges />} />
            </Route>

            {/* Sadece eğitmen */}
            <Route element={<ProtectedRoute roles={['instructor']} />}>
              <Route path="/dashboard" element={<TeacherDashboard />} />
              <Route path="/grading" element={<TeacherGrading />} />
              <Route path="/grading/:assignmentId" element={<TeacherGrading />} />
            </Route>

            {/* Sadece yönetici */}
            <Route element={<ProtectedRoute roles={['admin']} />}>
              <Route path="/admin/users" element={<AdminUsers />} />
            </Route>
          </Route>

          <Route path="/" element={<RootRedirect />} />
          <Route path="*" element={<RootRedirect />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
