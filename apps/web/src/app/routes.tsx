import type { Module, Role } from '@visitor/shared';
import { lazy, Suspense } from 'react';
import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { DevicesPanel } from '../admin/DevicesPanel';
import { DepartmentsPage } from '../admin/DepartmentsPage';
import { DesignationsPage } from '../admin/DesignationsPage';
import { PremisesPage } from '../admin/PremisesPage';
import { PremisesPosterPage } from '../admin/PremisesPosterPage';
import { UsersPage } from '../admin/UsersPage';
import { AccessPage } from '../admin/AccessPage';
import { useAuth } from '../auth/AuthProvider';
import { LoginPage } from '../auth/LoginPage';
import { PasswordPage } from '../auth/PasswordPage';
import { homeForModules, RequireModule, useModules } from '../auth/RequireModule';
import { RequireRole } from '../auth/RequireRole';
import { DashboardPage } from '../desk/DashboardPage';
import { DeskPage } from '../desk/DeskPage';
import { GatePassPage } from '../desk/GatePassPage';
import { RegisterPage } from '../desk/RegisterPage';
import { ApprovalPage } from '../host/ApprovalPage';
import { DelegateSetting } from '../host/DelegateSetting';
import { InviteForm } from '../host/InviteForm';
import { MyVisitsPage } from '../host/MyVisitsPage';
import { Layout } from '../ui/Layout';
import { InvitePage } from '../visitor/InvitePage';
import { PrivacyPage } from '../visitor/PrivacyPage';
import { SelfCheckInPage } from '../visitor/SelfCheckInPage';

// The camera scanner and its QR decoder load only when a guard opens this page.
const ScanPage = lazy(() => import('../desk/ScanPage').then((m) => ({ default: m.ScanPage })));
// The Excel reader loads only with this page.
const PartiesPage = lazy(() => import('../admin/PartiesPage').then((m) => ({ default: m.PartiesPage })));

const ALL_ROLES: Role[] = ['guard', 'employee', 'reception', 'security', 'admin'];

/** The super admin platform panel comes later; the web app only shows this notice for now. */
function PlatformHome() {
  const { logout } = useAuth();
  return (
    <main className="auth-page">
      <div className="auth-card">
        <h1>Platform admin</h1>
        <p className="muted">The plans and businesses panel is coming soon. For now, this is managed through the API.</p>
        <button type="button" onClick={() => void logout()}>
          Log out
        </button>
      </div>
    </main>
  );
}

/** Sends each person to the first page their modules allow. */
function Home() {
  const { user } = useAuth();
  const { modules, ready } = useModules();
  if (!user) return <Navigate to="/login" replace />;
  if (!ready && user.role !== 'super_admin') return null;
  return <Navigate to={homeForModules(user.role, modules)} replace />;
}

/** /desk opens the first gate page this person can use. */
function DeskHome() {
  const { modules, ready } = useModules();
  if (!ready) return null;
  if (modules.includes('approvals')) return <Navigate to="pending" replace />;
  if (modules.includes('desk')) return <Navigate to="expected" replace />;
  if (modules.includes('register')) return <Navigate to="register" replace />;
  return <Navigate to="/" replace />;
}

const Allow = ({ module, anyOf }: { module?: Module; anyOf?: Module[] }) => (
  <RequireModule module={module} anyOf={anyOf}>
    <Outlet />
  </RequireModule>
);

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/v/:token" element={<InvitePage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      {/* Premises QR poster: visitors check themselves in. */}
      <Route path="/p/:business/:premises" element={<SelfCheckInPage />} />
      <Route
        path="/admin/premises/:id/poster"
        element={
          <RequireModule module="premises">
            <PremisesPosterPage />
          </RequireModule>
        }
      />
      <Route
        path="/platform"
        element={
          <RequireRole roles={['super_admin']}>
            <PlatformHome />
          </RequireRole>
        }
      />

      {/* The side menu is rendered once; only the page inside changes. */}
      <Route
        element={
          <RequireRole roles={ALL_ROLES}>
            <Layout />
          </RequireRole>
        }
      >
        <Route path="/dashboard" element={<Allow module="dashboard" />}>
          <Route index element={<DashboardPage />} />
        </Route>
        <Route path="/desk">
          <Route index element={<DeskHome />} />
          <Route element={<Allow module="approvals" />}>
            <Route path="pending" element={<DeskPage key="pending" section="pending" />} />
          </Route>
          <Route element={<Allow module="desk" />}>
            <Route path="expected" element={<DeskPage key="expected" section="expected" />} />
            <Route path="inside" element={<DeskPage key="inside" section="inside" />} />
            <Route
              path="scan"
              element={
                <Suspense fallback={<p className="muted">Opening the camera…</p>}>
                  <ScanPage />
                </Suspense>
              }
            />
          </Route>
          <Route element={<Allow module="register" />}>
            <Route path="register" element={<RegisterPage />} />
          </Route>
          <Route element={<Allow anyOf={['desk', 'register']} />}>
            <Route path="gate-pass/:id" element={<GatePassPage />} />
          </Route>
        </Route>
        <Route path="/my" element={<Allow module="visitors" />}>
          <Route index element={<MyVisitsPage />} />
          <Route path="invite" element={<InviteForm />} />
          <Route path="backup" element={<DelegateSetting />} />
          <Route path="visits/:id" element={<ApprovalPage />} />
        </Route>
        <Route path="/admin/devices" element={<Allow module="devices" />}>
          <Route index element={<DevicesPanel />} />
        </Route>
        <Route path="/account/password" element={<PasswordPage />} />
        <Route path="/admin">
          <Route index element={<Navigate to="/" replace />} />
          <Route element={<Allow module="users" />}>
            <Route path="users" element={<UsersPage />} />
            <Route path="access" element={<AccessPage />} />
          </Route>
          <Route element={<Allow module="premises" />}>
            <Route path="premises" element={<PremisesPage />} />
          </Route>
          <Route element={<Allow module="departments" />}>
            <Route path="departments" element={<DepartmentsPage />} />
            <Route path="designations" element={<DesignationsPage />} />
          </Route>
          <Route element={<Allow module="parties" />}>
            <Route
              path="parties"
              element={
                <Suspense fallback={<p className="muted">Loading…</p>}>
                  <PartiesPage />
                </Suspense>
              }
            />
          </Route>
          {/* Old bookmarks. */}
          <Route path="members" element={<Navigate to="/admin/users" replace />} />
          <Route path="sites" element={<Navigate to="/admin/premises" replace />} />
        </Route>
      </Route>

      <Route path="/" element={<Home />} />
      <Route path="*" element={<p className="page-message">Page not found.</p>} />
    </Routes>
  );
}
