import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { homeFor, useAuth } from './lib/auth';
import { Spinner } from './components/ui';
import AppLayout from './layouts/AppLayout';
import StudentLayout from './layouts/StudentLayout';
import Login from './pages/auth/Login';
import ForgotPassword from './pages/auth/ForgotPassword';
import ResetPassword from './pages/auth/ResetPassword';
import Register from './pages/auth/Register';
import Account from './pages/auth/Account';
import Inbox from './pages/auth/Inbox';
import Dashboard from './pages/admin/Dashboard';
import Students from './pages/admin/Students';
import StudentDetail from './pages/admin/StudentDetail';
import Payments from './pages/admin/Payments';
import Meals from './pages/admin/Meals';
import Attendance from './pages/admin/Attendance';
import Reports from './pages/admin/Reports';
import Notifications from './pages/admin/Notifications';
import Users from './pages/admin/Users';
import SettingsPage from './pages/admin/Settings';
import Audit from './pages/admin/Audit';
import PlatformOrganizations from './pages/platform/Organizations';
import PlatformAudit from './pages/platform/Audit';
import Scanner from './pages/staff/Scanner';
import TodayMeals from './pages/staff/TodayMeals';
import StudentHome from './pages/student/Home';
import StudentQr from './pages/student/MyQr';
import StudentPayments from './pages/student/MyPayments';
import StudentMeals from './pages/student/MyMeals';
import StudentProfile from './pages/student/Profile';

function Guard({ roles, children }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (roles && !roles.includes(user.role)) return <Navigate to={homeFor(user)} replace />;
  return children;
}

function Home() {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  return <Navigate to={homeFor(user)} replace />;
}

function NotFound() {
  return (
    <div className="py-20 text-center">
      <p className="text-5xl font-bold text-navy-800">404</p>
      <p className="mt-2 text-slate-600">That page does not exist.</p>
      <a href="/" className="mt-4 inline-block font-semibold text-brand-600 underline">Go to your home page</a>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      <Route element={<Guard roles={['ADMIN', 'STAFF', 'SUPER_ADMIN']}><AppLayout /></Guard>}>
        <Route path="/scanner" element={<Scanner />} />
        <Route path="/meals-today" element={<TodayMeals />} />
        <Route path="/inbox" element={<Inbox />} />
      </Route>
      <Route element={<Guard roles={['ADMIN', 'STAFF', 'SUPER_ADMIN']}><AppLayout /></Guard>}>
        <Route path="/account" element={<Account />} />
      </Route>

      <Route element={<Guard roles={['SUPER_ADMIN']}><AppLayout /></Guard>}>
        <Route path="/platform" element={<PlatformOrganizations />} />
        <Route path="/platform/audit" element={<PlatformAudit />} />
      </Route>

      <Route element={<Guard roles={['ADMIN', 'SUPER_ADMIN']}><AppLayout /></Guard>}>
        <Route path="/admin" element={<Dashboard />} />
        <Route path="/admin/students" element={<Students />} />
        <Route path="/admin/students/:id" element={<StudentDetail />} />
        <Route path="/admin/payments" element={<Payments />} />
        <Route path="/admin/meals" element={<Meals />} />
        <Route path="/admin/attendance" element={<Attendance />} />
        <Route path="/admin/reports" element={<Reports />} />
        <Route path="/admin/notifications" element={<Notifications />} />
        <Route path="/admin/users" element={<Users />} />
        <Route path="/admin/settings" element={<SettingsPage />} />
        <Route path="/admin/audit" element={<Audit />} />
      </Route>

      <Route element={<Guard roles={['STUDENT']}><StudentLayout /></Guard>}>
        <Route path="/me" element={<StudentHome />} />
        <Route path="/me/qr" element={<StudentQr />} />
        <Route path="/me/payments" element={<StudentPayments />} />
        <Route path="/me/meals" element={<StudentMeals />} />
        <Route path="/me/profile" element={<StudentProfile />} />
        <Route path="/me/notifications" element={<Inbox />} />
        <Route path="/me/account" element={<Account />} />
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
