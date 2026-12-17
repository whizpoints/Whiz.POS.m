import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './store/auth';
import { Login } from './components/Login';
import { CredentialSetup } from './components/CredentialSetup';
import { LicenseGate } from './components/LicenseGate';
import { apiGet } from './lib/api';
import { Toaster } from './components/Toaster';
import { POS } from './pos/POS';
import { AdminApp } from './admin/AdminApp';

function Splash() {
  return (
    <div className="app-loading">
      <div className="spinner" />
      <div>Starting WhizPoint POS…</div>
    </div>
  );
}

/**
 * Back office is strictly ADMIN-only: cashiers (and managers) are sent back
 * to the till. The backend enforces the same rule on /api/admin-style
 * routes (users, settings, dashboard, reports, audit reads, sync, setup).
 */
function RequireAdmin() {
  const { token, user } = useAuth();
  if (!token) return <Navigate to="/login" replace />;
  if (String(user?.role || '').toUpperCase() !== 'ADMIN') {
    return <Navigate to="/pos" replace />;
  }
  return <AdminApp />;
}

export default function App() {
  const { ready, token, user, init } = useAuth();

  useEffect(() => {
    // Strict session: never launch into a previously signed-in user. The
    // Electron main process also clears localStorage before first load;
    // this sessionStorage guard covers plain-browser runs. A reload within
    // the same launch keeps the session (flag survives), a relaunch does not.
    try {
      if (!sessionStorage.getItem('whizpos.launched')) {
        localStorage.removeItem('whizpos.token');
        localStorage.removeItem('whizpos.session');
        sessionStorage.setItem('whizpos.launched', '1');
      }
    } catch {}
    init();
  }, [init]);

  const [license, setLicense] = useState<any>(null);
  const refreshLicense = useCallback(() => {
    apiGet<any>('/api/license/status')
      .then(setLicense)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshLicense();
    const timer = window.setInterval(refreshLicense, 60_000);
    return () => window.clearInterval(timer);
  }, [refreshLicense]);

  if (!ready) return <Splash />;

  // A flagged account cannot reach the till until it replaces the temporary
  // PIN/password. This gate runs for every route, so deep links cannot bypass it.
  if (token && user?.mustChangePin) {
    return (
      <>
        <CredentialSetup />
        <Toaster />
      </>
    );
  }

  // License gate: expired/invalid/revoked licenses lock the till until a
  // valid license is activated. Trial and grace periods pass through.
  if (license?.locked) {
    return (
      <>
        <LicenseGate status={license} onActivated={refreshLicense} />
        <Toaster />
      </>
    );
  }

  return (
    <>
      <Routes>
        <Route
          path="/login"
          element={token ? <Navigate to="/pos" replace /> : <Login />}
        />
        <Route
          path="/pos"
          element={token ? <POS /> : <Navigate to="/login" replace />}
        />
        <Route path="/admin/*" element={<RequireAdmin />} />
        <Route path="*" element={<Navigate to={token ? '/pos' : '/login'} replace />} />
      </Routes>
      <Toaster />
    </>
  );
}
