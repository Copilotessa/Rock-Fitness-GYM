import { Routes, Route, Navigate } from 'react-router-dom';
import ProtectedRoute from './auth/ProtectedRoute.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import RegistrationRequests from './pages/RegistrationRequests.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Settings from './pages/Settings.jsx';
import Members from './pages/Members.jsx';
import MemberForm from './pages/MemberForm.jsx';
import MemberDetail from './pages/MemberDetail.jsx';
import Packages from './pages/Packages.jsx';
import Trainers from './pages/Trainers.jsx';
import TrainerDetail from './pages/TrainerDetail.jsx';
import Fees from './pages/Fees.jsx';
import Receipt from './pages/Receipt.jsx';
import Accounts from './pages/Accounts.jsx';
import AccountLedger from './pages/AccountLedger.jsx';
import Expenses from './pages/Expenses.jsx';
import Reports from './pages/Reports.jsx';
import ReportView from './pages/ReportView.jsx';

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="members" element={<Members />} />
        <Route path="registration-requests" element={<RegistrationRequests />} />
        <Route path="members/new" element={<MemberForm />} />
        <Route path="members/:id" element={<MemberDetail />} />
        <Route path="members/:id/edit" element={<MemberForm />} />
        <Route path="packages" element={<Packages />} />
        <Route path="trainers" element={<Trainers />} />
        <Route path="trainers/:id" element={<TrainerDetail />} />
        <Route path="fees" element={<Fees />} />
        <Route path="fees/receipt/:id" element={<Receipt />} />
        <Route
          path="accounts"
          element={
            <ProtectedRoute roles={['owner']}>
              <Accounts />
            </ProtectedRoute>
          }
        />
        <Route
          path="accounts/:id"
          element={
            <ProtectedRoute roles={['owner']}>
              <AccountLedger />
            </ProtectedRoute>
          }
        />
        <Route path="expenses" element={<Expenses />} />
        <Route path="reports" element={<Reports />} />
        <Route path="reports/:name" element={<ReportView />} />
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
