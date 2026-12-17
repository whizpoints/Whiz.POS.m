import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Boxes,
  Contact,
  LayoutDashboard,
  LogOut,
  ReceiptText,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Store,
  Truck,
  UsersRound,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../store/auth';
import { apiGet } from '../lib/api';
import { toast } from '../components/Toaster';
import { initials, useClock } from './ui';
import { AdminDashboard } from './AdminDashboard';
import { AdminSales } from './AdminSales';
import { AdminInventory } from './AdminInventory';
import { AdminStaff } from './AdminStaff';
import { AdminCustomers } from './AdminCustomers';
import { AdminSuppliers } from './AdminSuppliers';
import { AdminReports } from './AdminReports';
import { AdminMpesa } from './AdminMpesa';
import { AdminAudit } from './AdminAudit';
import { AdminSync } from './AdminSync';
import { AdminSettings } from './AdminSettings';

const NAV = [
  {
    label: 'Overview',
    items: [{ to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true }],
  },
  {
    label: 'Selling',
    items: [
      { to: '/admin/sales', label: 'Sales & receipts', icon: ReceiptText },
      { to: '/admin/customers', label: 'Customers', icon: Contact },
    ],
  },
  {
    label: 'Catalogue',
    items: [
      { to: '/admin/inventory', label: 'Inventory', icon: Boxes },
      { to: '/admin/suppliers', label: 'Suppliers', icon: Truck },
    ],
  },
  {
    label: 'People',
    items: [{ to: '/admin/staff', label: 'Staff & ID cards', icon: UsersRound }],
  },
  {
    label: 'Money',
    items: [
      { to: '/admin/reports', label: 'Reports', icon: BarChart3 },
      { to: '/admin/mpesa', label: 'M-Pesa', icon: Smartphone },
    ],
  },
  {
    label: 'Control',
    items: [
      { to: '/admin/audit', label: 'Audit trail', icon: ShieldCheck },
      { to: '/admin/sync', label: 'Backoffice sync', icon: RefreshCw },
      { to: '/admin/settings', label: 'Settings', icon: Settings },
    ],
  },
];

const PAGE_META: Record<string, { title: string; subtitle: string }> = {
  '/admin': { title: 'Dashboard', subtitle: 'Today at a glance across the store.' },
  '/admin/sales': { title: 'Sales & receipts', subtitle: 'Every transaction, void and receipt.' },
  '/admin/inventory': { title: 'Inventory', subtitle: 'Products, stock levels and movements.' },
  '/admin/staff': { title: 'Staff & ID cards', subtitle: 'Accounts, PINs and scannable staff badges.' },
  '/admin/customers': { title: 'Customers', subtitle: 'Loyalty, contact details and spend history.' },
  '/admin/suppliers': { title: 'Suppliers', subtitle: 'Delivery partners and product sources.' },
  '/admin/reports': { title: 'Reports', subtitle: 'Sales, stock valuation and Z-reports.' },
  '/admin/mpesa': { title: 'M-Pesa', subtitle: 'STK push, Daraja credentials and reconciliation.' },
  '/admin/audit': { title: 'Audit trail', subtitle: 'Every override, void and protected action.' },
  '/admin/sync': { title: 'Backoffice sync', subtitle: 'Pair this till and keep data in step.' },
  '/admin/settings': { title: 'Settings', subtitle: 'Store profile, printing and backups.' },
};

export function AdminApp() {
  const navigate = useNavigate();
  const location = useLocation();
  const clock = useClock();
  const { user, outlet, logout, isAdmin } = useAuth();
  const [linked, setLinked] = useState(false);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const status = await apiGet('/api/sync/status');
        if (!cancelled) {
          setLinked(!!status.config?.linked);
          setSyncing(!!status.syncing);
        }
      } catch {}
    };
    refresh();
    const timer = window.setInterval(refresh, 45_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  if (!isAdmin()) {
    return (
      <div className="admin-denied">
        <div className="denied-card">
          <ShieldCheck size={44} color="#f59e0b" />
          <h1>Admin access only</h1>
          <p>
            The back office is restricted to administrators. Your current role is{' '}
            <strong>{user?.role}</strong>. Managers can still authorize till actions (voids,
            removals) with a PIN or staff card without entering the back office.
          </p>
          <button className="btn btn-primary" onClick={() => navigate('/pos')}>
            Return to the till
          </button>
        </div>
      </div>
    );
  }

  const meta = PAGE_META[location.pathname] || {
    title: 'Back office',
    subtitle: 'WhizPoint standalone POS.',
  };

  function signOut() {
    logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="admin-shell">
      <aside className="admin-side">
        <div className="brand">
          <img className="logo-img" src="/logo.png" alt="WhizPoint" />
          <div>
            <div style={{ lineHeight: 1.1 }}>WhizPoint</div>
            <div className="muted small" style={{ fontWeight: 500 }}>
              Back office
            </div>
          </div>
        </div>

        <nav className="admin-nav">
          {NAV.map((group) => (
            <div key={group.label} className="nav-group">
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={(item as any).end}
                    className={({ isActive }) => (isActive ? 'active' : '')}
                  >
                    <Icon size={17} />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="side-foot">
          <button className="btn btn-primary btn-block" onClick={() => navigate('/pos')}>
            <Store size={16} /> Open the till
          </button>
          <div className="side-user">
            <div className="side-avatar">{initials(user?.name)}</div>
            <div style={{ minWidth: 0 }}>
              <div className="side-user-name">{user?.name}</div>
              <div className="side-user-role">{user?.role}</div>
            </div>
            <button className="icon-btn" title="Sign out" onClick={signOut}>
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      <main className="admin-main">
        <header className="admin-top">
          <div className="admin-crumbs">
            <span className="crumb-root">WhizPoint POS</span>
            <span className="crumb-sep">/</span>
            <span className="crumb-current">{meta.title}</span>
          </div>
          <div className="admin-top-spacer" />
          <div className="top-chip">
            <span className="top-chip-label">Outlet</span>
            <strong>{outlet?.name || 'Main Outlet'}</strong>
          </div>
          <div className="top-chip">
            <span className="top-chip-label">{clock.toLocaleDateString('en-KE', { weekday: 'short', day: '2-digit', month: 'short' })}</span>
            <strong>{clock.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}</strong>
          </div>
          <button
            className={`pill ${linked ? 'green' : 'amber'}`}
            title={linked ? 'Backoffice linked' : 'Not linked to a backoffice'}
            onClick={() => navigate('/admin/sync')}
          >
            {linked ? <Wifi size={12} /> : <WifiOff size={12} />}
            {syncing ? 'Syncing' : linked ? 'Linked' : 'Standalone'}
          </button>
        </header>

        <div className="admin-content">
          <Routes>
            <Route index element={<AdminDashboard />} />
            <Route path="sales" element={<AdminSales />} />
            <Route path="inventory" element={<AdminInventory />} />
            <Route path="staff" element={<AdminStaff />} />
            <Route path="customers" element={<AdminCustomers />} />
            <Route path="suppliers" element={<AdminSuppliers />} />
            <Route path="reports" element={<AdminReports />} />
            <Route path="mpesa" element={<AdminMpesa />} />
            <Route path="audit" element={<AdminAudit />} />
            <Route path="sync" element={<AdminSync />} />
            <Route path="settings" element={<AdminSettings />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}
