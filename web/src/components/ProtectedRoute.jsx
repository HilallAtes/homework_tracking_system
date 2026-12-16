import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Forbidden from '../pages/Forbidden';

/**
 * Kullanım:
 *  <Route element={<ProtectedRoute roles={['teacher']} />}> ...alt rotalar... </Route>
 *  <ProtectedRoute><Layout/></ProtectedRoute>
 */
export default function ProtectedRoute({ roles, children }) {
  const { isAuthenticated, user } = useAuth();
  const location = useLocation();

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  // Rol uymuyorsa 403 sayfası (adres çubuğuna başka rolün rotası yazılınca)
  if (roles && !roles.includes(user.role)) {
    return <Forbidden />;
  }
  return children ?? <Outlet />;
}
