import { Routes, Route, Navigate } from 'react-router-dom';
import ProtectedRoute from './auth/ProtectedRoute.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import ComingSoon from './pages/ComingSoon.jsx';
import Settings from './pages/Settings.jsx';
import Members from './pages/Members.jsx';
import MemberForm from './pages/MemberForm.jsx';
import MemberDetail from './pages/MemberDetail.jsx';
import Packages from './pages/Packages.jsx';
import Trainers from './pages/Trainers.jsx';
import Fees from './pages/Fees.jsx';
import Receipt from './pages/Receipt.jsx';
import Accounts from './pages/Accounts.jsx';
import AccountLedger from './pages/AccountLedger.jsx';
import Expenses from './pages/Expenses.jsx';

const SECTIONS = ['reports'];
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
        <Route path="members" element={<Members />} />
        <Route path="members/new" element={<MemberForm />} />
        <Route path="members/:id" element={<MemberDetail />} />
        <Route path="members/:id/edit" element={<MemberForm />} />
        <Route path="packages" element={<Packages />} />
        <Route path="trainers" element={<Trainers />} />
        <Route path="fees" element={<Fees />} />
        <Route path="fees/receipt/:id" element={<Receipt />} />
        <Route path="accounts" element={<Accounts />} />
        <Route path="accounts/:id" element={<AccountLedger />} />
        <Route path="expenses" element={<Expenses />} />
        {SECTIONS.map((s) => (
          <Route key={s} path={s} element={<ComingSoon title={titleCase(s)} />} />
        ))}
        <Route
          path="settings"
          element={
            <ProtectedRoute roles={['owner']}>
              <Settings />
            </ProtectedRoute>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
