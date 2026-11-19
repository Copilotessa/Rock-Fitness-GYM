import { Routes, Route, Navigate } from 'react-router-dom';
import ProtectedRoute from './auth/ProtectedRoute.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import ComingSoon from './pages/ComingSoon.jsx';

const SECTIONS = ['members', 'packages', 'trainers', 'fees', 'accounts', 'expenses', 'reports'];
const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Dashboard />} />
        {SECTIONS.map((s) => (
          <Route key={s} path={s} element={<ComingSoon title={titleCase(s)} />} />
        ))}
        <Route
          path="settings"
          element={
            <ProtectedRoute roles={['owner']}>
              <ComingSoon title="Settings" />
            </ProtectedRoute>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
