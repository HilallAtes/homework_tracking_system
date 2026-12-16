import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { homeFor, useAuth } from '../context/AuthContext';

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
  if (roles && !roles.includes(user.role)) {
    return <Navigate to={homeFor(user.role)} replace />;
  }
  return children ?? <Outlet />;
}
