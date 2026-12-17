import { BrowserRouter as Router, Routes, Route, Link, NavLink, useLocation, useNavigate, Outlet } from 'react-router-dom';
import { FileText,
  ShieldCheck, BarChart3, Menu, X, LogIn,
  Package, Users, UserCog, FileBarChart,
  Search, Sun, Moon, ChevronDown, Receipt, Warehouse, PieChart,
  Sliders, Building2, Clock, KeyRound
} from 'lucide-react';
import { useState, useEffect, createContext, useContext, type ReactNode } from 'react';


import { mutate } from 'swr';
import { io } from 'socket.io-client';

import AuthPage from './pages/AuthPage';
import TermsPage from './pages/TermsPage';
import PrivacyPage from './pages/PrivacyPage';
import LandingPage from './pages/LandingPage';
import LicenseSuccessPage from './pages/LicenseSuccessPage';
import LicensePurchasePage from './pages/LicensePurchasePage';
import UserLicenses from './pages/UserLicenses';
import Dashboard from './pages/Dashboard';
import SettingsPage from './pages/Settings';
import OutletsDevices from './pages/OutletsDevices';
import OutletDetails from './pages/OutletDetails';
import Pricing from './pages/Pricing';
import FAQ from './pages/FAQ';
import Docs from './pages/Docs';
import NotFound from './pages/NotFound';
import Inventory from './pages/Inventory';
import VerifyEmailPage from './pages/VerifyEmailPage';
import VerifyDocument from './pages/VerifyDocument';
import ConnectServer from './pages/ConnectServer';
import { BranchProvider, useBranchContext, clearBranchCache } from './context/BranchContext';
import { resetPosStore } from './store/posStore';

import Customers from './pages/Customers';
import Sales from './pages/Sales';
import Staff from './pages/Staff';
import Suppliers from './pages/Suppliers';
import Reports from './pages/Reports';
import MpesaReconciliation from './pages/MpesaReconciliation';
import MpesaDocs from './pages/docs/MpesaDocs';
import Documents from './pages/Documents';
import { ConfirmProvider } from './context/ConfirmContext';
import { Toaster } from 'react-hot-toast';

import AdminLayout from './pages/admin/AdminLayout';
import AdminOverview from './pages/admin/AdminOverview';
import AdminTenants from './pages/admin/AdminTenants';
import AdminBroadcasts from './pages/admin/AdminBroadcasts';
import AdminSecurity from './pages/admin/AdminSecurity';
import AdminLicenses from './pages/admin/AdminLicenses';

function AdminWrapper({ children }: { children: ReactNode }) {
  return (
    <ProtectedRoute>
      <AdminLayout>{children}</AdminLayout>
    </ProtectedRoute>
  );
}

function DashboardWrapper({ children }: { children?: ReactNode }) {
  return (
    <ProtectedRoute>
      <BranchProvider>
        <DashboardLayout>{children}</DashboardLayout>
      </BranchProvider>
    </ProtectedRoute>
  );
}

type Theme = 'light' | 'dark' | 'system';

interface ThemeCtx {
  theme: Theme;
  setTheme: (t: Theme) => void;
  resolvedTheme: 'light' | 'dark';
}

const ThemeContext = createContext<ThemeCtx>({
  theme: 'system',
  setTheme: () => {},
  resolvedTheme: 'light',
});

export function useTheme() {
  return useContext(ThemeContext);
}

function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('whiz-theme') as Theme | null : null;
    return saved || 'light';
  });
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    localStorage.setItem('whiz-theme', theme);
    const root = document.documentElement;
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = theme === 'dark' || (theme === 'system' && systemDark);
    setResolvedTheme(isDark ? 'dark' : 'light');
    root.setAttribute('data-theme', isDark ? 'dark' : 'light');
    root.classList.toggle('dark', isDark);
  }, [theme]);

  useEffect(() => {
    if (theme !== 'system') return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => {
      const isDark = mql.matches;
      setResolvedTheme(isDark ? 'dark' : 'light');
      document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
      document.documentElement.classList.toggle('dark', isDark);
    };
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, resolvedTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

function ThemeToggle() {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const cycle = () => {
    setTheme(theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system');
  };
  return (
    <button
      onClick={cycle}
      className="btn btn-icon btn-secondary"
      title={`Theme: ${theme}`}
      aria-label="Toggle theme"
    >
      {resolvedTheme === 'dark' ? <Moon /> : <Sun />}
    </button>
  );
}

import { Navigate } from 'react-router-dom';

function ProtectedRoute({ children }: { children: ReactNode }) {
  const token = localStorage.getItem('whiz-token');
  const location = useLocation();
  
  if (!token) {
    return <Navigate to="/auth" state={{ from: location }} replace />;
  }

  try {
    // Simple JWT decode to check expiry
    const payload = JSON.parse(atob(token.split('.')[1]));
    if (payload.exp && payload.exp * 1000 < Date.now()) {
      // Token is expired
      console.warn("JWT token expired. Logging out.");
      localStorage.removeItem('whiz-token');
      localStorage.removeItem('whiz-user');
      localStorage.removeItem('whiz-business');
      localStorage.removeItem('pos-store');
      resetPosStore();
      return <Navigate to="/auth" replace />;
    }
  } catch (e) {
    // Invalid token structure
    console.error("Invalid JWT token format. Logging out.");
    localStorage.removeItem('whiz-token');
    localStorage.removeItem('whiz-user');
    localStorage.removeItem('whiz-business');
    return <Navigate to="/auth" replace />;
  }

  return <>{children}</>;
}

function App() {
  return (
    <ThemeProvider>
      <ConfirmProvider>
        <Router>
        <Toaster 
          position="top-right" 
          toastOptions={{
            style: {
              background: 'var(--bg-glass)',
              color: 'var(--text-main)',
              backdropFilter: 'blur(12px)',
              WebkitBackdropFilter: 'blur(12px)',
              border: '1px solid var(--border)',
              boxShadow: 'var(--shadow-lg)',
              borderRadius: '12px',
              padding: '16px',
              fontSize: '14px',
              fontWeight: '500',
            },
            success: {
              iconTheme: {
                primary: '#10b981',
                secondary: '#ffffff',
              },
            },
            error: {
              iconTheme: {
                primary: '#ef4444',
                secondary: '#ffffff',
              },
            },
          }}
        />
        <Routes>
          <Route path="/" element={<PublicLayout><LandingPage /></PublicLayout>} />
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/pricing" element={<PublicLayout><Pricing /></PublicLayout>} />
          <Route path="/faq" element={<PublicLayout><FAQ /></PublicLayout>} />
          <Route path="/docs" element={<PublicLayout><Docs /></PublicLayout>} />
          <Route path="/terms" element={<PublicLayout><TermsPage /></PublicLayout>} />
          <Route path="/privacy" element={<PublicLayout><PrivacyPage /></PublicLayout>} />
          <Route path="/license/success" element={<PublicLayout><LicenseSuccessPage /></PublicLayout>} />
          <Route path="/license/buy" element={<PublicLayout><LicensePurchasePage /></PublicLayout>} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/V/:code" element={<PublicLayout><VerifyDocument /></PublicLayout>} />
          <Route element={<DashboardWrapper />}>
            <Route path="/connect/server/:requestId" element={<ConnectServer />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/dashboard/settings" element={<SettingsPage />} />
            <Route path="/dashboard/outlets" element={<OutletsDevices />} />
            <Route path="/dashboard/outlets/:id" element={<OutletDetails />} />
            <Route path="/dashboard/inventory" element={<Inventory />} />
            <Route path="/dashboard/sales" element={<Sales />} />
            <Route path="/dashboard/customers" element={<Customers />} />
            <Route path="/dashboard/staff" element={<Staff />} />
            <Route path="/dashboard/suppliers" element={<Suppliers />} />
            <Route path="/dashboard/reports" element={<Reports />} />
            <Route path="/dashboard/reconciliation" element={<MpesaReconciliation />} />
            <Route path="/dashboard/documents" element={<Documents />} />
            <Route path="/dashboard/security" element={<SettingsPage />} />
            <Route path="/dashboard/licenses" element={<UserLicenses />} />
            <Route path="/dashboard/docs/mpesa" element={<MpesaDocs />} />
          </Route>

          {/* Super Admin Routes */}
          <Route path="/admin" element={<Navigate to="/admin/overview" />} />
          <Route path="/admin/overview" element={<AdminWrapper><AdminOverview /></AdminWrapper>} />
          <Route path="/admin/tenants" element={<AdminWrapper><AdminTenants /></AdminWrapper>} />
          <Route path="/admin/broadcasts" element={<AdminWrapper><AdminBroadcasts /></AdminWrapper>} />
          <Route path="/admin/security" element={<AdminWrapper><AdminSecurity /></AdminWrapper>} />
          <Route path="/admin/licenses" element={<AdminWrapper><AdminLicenses /></AdminWrapper>} />

          <Route path="*" element={<PublicLayout><NotFound /></PublicLayout>} />
          </Routes>
        </Router>
      </ConfirmProvider>
    </ThemeProvider>
  );
}



/* ============================================================
   PUBLIC LAYOUT (Landing, Auth, Pricing, FAQ, Docs)
============================================================ */
function PublicLayout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const isLanding = location.pathname === '/';
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener('scroll', onScroll);
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className="min-h-screen relative app-shell">
      <div className="bg-orb bg-orb-1"></div>
      <div className="bg-orb bg-orb-2"></div>

      <nav className={`public-nav ${scrolled ? 'scrolled' : ''} ${location.pathname === '/' ? 'dark-nav' : ''}`}>
        <div className="public-nav-inner">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="sidebar-logo">
              <img src="/logo.png" alt="Whiz POS" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
            </div>
            <div className="sidebar-brand">Whiz <span>POS</span></div>
          </Link>

          <div className="public-nav-links">
            <Link to="/pricing" className="nav-link">Pricing</Link>
            <Link to="/faq" className="nav-link">FAQ</Link>
            <Link to="/docs" className="nav-link">Documentation</Link>
            <Link to="/license/buy" className="nav-link">Buy license</Link>
          </div>

          <div className="public-nav-cta">
            <Link to="/auth" className="btn" style={{ background: 'var(--accent-primary)', color: '#fff', height: 36, padding: '0 16px', fontSize: 13, display: 'flex', alignItems: 'center', borderRadius: 8 }}>Sign In</Link>
            <ThemeToggle />
          </div>
        </div>
      </nav>



      <main className="min-h-screen flex flex-col relative z-10">
        {children}
      </main>

            <footer className={`mt-16 border-t transition-colors ${
        isLanding 
          ? 'bg-slate-950/80 border-white/10 text-slate-300' 
          : 'bg-white/90 dark:bg-slate-950/80 border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300'
      }`}>
        <div className="py-10 px-4 sm:px-6 lg:px-8">
          <div className="max-w-6xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6">
            
            {/* Brand Logo & Slogan */}
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-cyan-500 to-blue-600 flex items-center justify-center p-1.5 shadow-md">
                <img src="/logo.png" alt="Whiz POS" className="w-full h-full object-contain brightness-0 invert" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
              </div>
              <div>
                <div className="font-heading font-black text-base tracking-tight text-slate-900 dark:text-white">
                  Whiz <span className="text-cyan-500">POS</span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                  Modern Retail Operating System
                </div>
              </div>
            </div>

            {/* Navigation & Legal Links */}
            <div className="flex items-center gap-6 flex-wrap justify-center text-xs font-semibold text-slate-600 dark:text-slate-300">
              <Link to="/pricing" className="hover:text-cyan-500 dark:hover:text-cyan-400 transition-colors">Pricing</Link>
              <Link to="/faq" className="hover:text-cyan-500 dark:hover:text-cyan-400 transition-colors">FAQ</Link>
              <Link to="/docs" className="hover:text-cyan-500 dark:hover:text-cyan-400 transition-colors">Documentation</Link>
              <Link to="/terms" className="hover:text-cyan-500 dark:hover:text-cyan-400 transition-colors">Terms of Service</Link>
              <Link to="/privacy" className="hover:text-cyan-500 dark:hover:text-cyan-400 transition-colors">Privacy Policy</Link>
              <Link to="/dashboard" className="hover:text-cyan-500 dark:hover:text-cyan-400 transition-colors">Dashboard</Link>
            </div>

            {/* Copyright */}
            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              &copy; {new Date().getFullYear()} Whiz POS. All rights reserved.
            </div>

          </div>
        </div>
      </footer>
    </div>
  );
}

/* ============================================================
   DASHBOARD LAYOUT (Back office)
============================================================ */

function RealTimeClock() {
  const [time, setTime] = useState(new Date());
  
  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  
  return (
    <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50/80 border border-slate-200/60 shadow-sm text-slate-700 font-mono text-[13px] tracking-wide backdrop-blur-sm mr-2 transition-all hover:bg-slate-100 hover:shadow">
      <Clock className="w-3.5 h-3.5 text-sky-500" />
      {time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
    </div>
  );
}

function DashboardLayout({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { locations, activeLocationId, isLoading, isLocked } = useBranchContext();

    const [user, setUser] = useState<any>(() => {
    try {
      const uStr = localStorage.getItem('whiz-user');
      if (uStr && uStr !== 'undefined') return JSON.parse(uStr);
    } catch(e) {}
    return {};
  });

  useEffect(() => {
    const fetchUser = async () => {
      try {
        const token = localStorage.getItem('whiz-token');
        if (!token) return;
        const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || window.location.origin;
        const res = await fetch(`${API_BASE_URL}/api/auth/me`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          setUser((prev: any) => ({ ...prev, ...data }));
          localStorage.setItem('whiz-user', JSON.stringify({ ...user, ...data }));
        }
      } catch (err) {}
    };
    fetchUser();
  }, []);

  // WebPortal Real-Time Socket Connection
  useEffect(() => {
    if (!user?.businessId) return;

    const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || window.location.origin;
    const socket = io(API_BASE_URL, {
      reconnection: true,
      reconnectionDelay: 1000,
    });

    socket.on('connect', () => {
      console.log('[WebPortal Socket] Connected for real-time updates');
      socket.emit('join_business', user.businessId);
    });

    socket.on('dashboard_update', (data) => {
      console.log('[WebPortal Socket] Received dashboard update:', data);
      // Revalidate all SWR queries globally to instantly update the UI without refreshing
      mutate(() => true, undefined, { revalidate: true });
    });

    return () => {
      socket.disconnect();
    };
  }, [user?.businessId]);

  const handleLogout = () => {
    clearBranchCache();
    localStorage.removeItem('whiz-token');
    localStorage.removeItem('whiz-user');
    localStorage.removeItem('whiz-business');
    localStorage.removeItem('pos-store');
    resetPosStore();
    navigate('/auth');
  };

  const navGroups = [
    {
      label: 'Main',
      items: [
        { to: '/dashboard', icon: <BarChart3 />, label: 'Overview' },
        { to: '/dashboard/sales', icon: <Receipt />, label: 'Sales & Receipts' },
        { to: '/dashboard/inventory', icon: <Package />, label: 'Inventory' },
        { to: '/dashboard/customers', icon: <Users />, label: 'Customers' },
      ],
    },
    {
      label: 'Operations',
      items: [
        { to: '/dashboard/staff', icon: <UserCog />, label: 'Staff & Roles' },
        { to: '/dashboard/suppliers', icon: <Warehouse />, label: 'Suppliers & PO' },
        { to: '/dashboard/reports', icon: <PieChart />, label: 'Reports' },
        { to: '/dashboard/documents', icon: <FileText />, label: 'Documents' },
        { to: '/dashboard/reconciliation', icon: <FileBarChart />, label: 'M-Pesa Recon' },
      ],
    },
    {
      label: 'System',
      items: [
        { to: '/dashboard/outlets', icon: <Building2 />, label: 'Outlets & Devices' },
        { to: '/dashboard/settings', icon: <Sliders />, label: 'API & Settings' },
        { to: '/dashboard/licenses', icon: <KeyRound />, label: 'Licenses' },
      ],
    },
  ];

  if (user?.isSuperAdmin) {
    navGroups.push({
      label: 'God Mode',
      items: [
        { to: '/admin', icon: <ShieldCheck className="text-[#00F0FF]" />, label: 'Platform Admin' },
      ],
    });
  }

  const breadcrumb = (() => {
    const path = location.pathname;
    const crumbs: { label: string; to?: string }[] = [{ label: 'Back Office', to: '/dashboard' }];
    if (path.startsWith('/dashboard')) {
      const seg = path.replace('/dashboard', '').replace(/^\//, '');
      const labelMap: Record<string, string> = {
        '': 'Overview',
        outlets: 'Outlets & Devices',
        settings: 'API & Settings',
        security: 'API Keys',
        licenses: 'Licenses',
        inventory: 'Inventory',
        sales: 'Sales & Receipts',
        customers: 'Customers',
        staff: 'Staff & Roles',
        suppliers: 'Suppliers & PO',
        reports: 'Reports',
      };
      if (labelMap[seg]) crumbs.push({ label: labelMap[seg] });
    }
    return crumbs;
  })();

  return (
    <div className="app-shell flex h-screen overflow-hidden">
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <Link to="/dashboard" className="flex items-center gap-2.5 hover:opacity-80 transition-opacity min-w-0">
            <div className="sidebar-logo shrink-0">
              <img src="/logo.png" alt="Logo" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
            </div>
            <div className="sidebar-brand text-[15px] leading-tight break-words truncate font-black tracking-tight" title={user?.businessName || user?.name || 'Whiz POS'}>
              {user?.businessName ? (
                <span className="text-sky-500">{user.businessName.split(' ')[0]}</span>
              ) : 'Whiz '}
              <span className="text-slate-800">
                {user?.businessName ? user.businessName.split(' ').slice(1).join(' ') : 'POS'}
              </span>
            </div>
          </Link>
          <button className="btn btn-icon btn-ghost ml-auto sidebar-toggle shrink-0" onClick={() => setMobileOpen(false)}>
            <X />
          </button>
        </div>

        <nav className="sidebar-nav">
          {navGroups.map(group => (
            <div key={group.label} className="nav-group">
              <div className="nav-section">{group.label}</div>
              {group.items.map(item => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/dashboard'}
                  className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                  onClick={() => setMobileOpen(false)}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="user-avatar overflow-hidden p-0 flex items-center justify-center bg-gray-100 text-gray-700">
            {user?.businessLogo ? <img src={user.businessLogo} alt="Logo" className="w-full h-full object-cover" /> : (user?.businessName ? user.businessName.slice(0,2).toUpperCase() : (user?.name ? user.name.slice(0,2).toUpperCase() : 'BU'))}
          </div>
          <div className="user-meta">
            <div className="user-name font-medium">{user?.businessName || 'Business Account'}</div>
            <div className="user-role text-xs text-slate-500">{user?.name || 'Staff'}</div>
          </div>
          <button className="btn btn-icon btn-ghost" title="Logout" onClick={handleLogout}>
            <LogIn className="rotate-180" />
          </button>
        </div>
      </aside>

      {mobileOpen && (
        <div className="sidebar-mobile-overlay" onClick={() => setMobileOpen(false)} />
      )}

      <div className="flex-1 flex flex-col main-with-sidebar min-w-0 h-screen overflow-y-auto relative">
        <div className="app-content flex-1 flex flex-col">
          <header className="topbar sticky top-0 z-[60] bg-white/90 backdrop-blur-md border-b border-slate-100 shadow-sm" style={{ padding: "0.75rem 1.5rem" }}>
            <div className="page-title-wrap min-w-0">
              <button className="btn btn-icon btn-secondary sidebar-toggle shrink-0" onClick={() => setMobileOpen(true)} aria-label="Menu">
                <Menu />
              </button>
              <div className="min-w-0">
                <div className="hidden md:flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                  {breadcrumb.map((c, i) => (
                    <span key={i} className="flex items-center gap-1.5">
                      {c.to ? <Link to={c.to} className="hover:text-[var(--accent-primary)] transition-colors">{c.label}</Link> : <span style={{ color: 'var(--text-secondary)' }}>{c.label}</span>}
                      {i < breadcrumb.length - 1 && <ChevronDown style={{ transform: 'rotate(-90deg)', width: 11, height: 11 }} />}
                    </span>
                  ))}
                </div>
                <h1 className="page-title">{breadcrumb[breadcrumb.length - 1].label}</h1>
              </div>
            </div>

            <div className="topbar-actions ml-auto flex shrink-0 items-center">
              <div className="flex items-center gap-2 mr-2">
                {!isLoading && isLocked && locations.find(l => l.id === activeLocationId) && (
                  <div className="border rounded-lg bg-gray-100 p-1 md:p-2 text-[11px] md:text-sm text-gray-600 truncate max-w-[120px] font-medium" title="You are assigned to this branch">
                    {locations.find(l => l.id === activeLocationId)?.name}
                  </div>
                )}
              </div>
              <div className="search-box hidden md:flex items-center">
                <Search className="w-4 h-4 shrink-0" />
                <input placeholder="Search sales, products..." className="w-full bg-transparent border-none outline-none text-sm" />
              </div>
              <div className="hidden md:block">
                <ThemeToggle />
              </div>
              
              <RealTimeClock />
              
              <div className="relative">
                <button 
                  onClick={() => setUserMenuOpen(!userMenuOpen)}
                  className="user-avatar border-0 cursor-pointer hover:opacity-80 transition-opacity w-8 h-8 sm:w-10 sm:h-10 text-xs sm:text-sm flex overflow-hidden p-0 items-center justify-center bg-gray-100 text-gray-700" 
                  title="Account Settings"
                >
                  {user?.businessLogo ? <img src={user.businessLogo} alt="Logo" className="w-full h-full object-cover" /> : (user?.businessName ? user.businessName.slice(0,2).toUpperCase() : (user?.name ? user.name.slice(0,2).toUpperCase() : 'AD'))}
                </button>
                
                {userMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setUserMenuOpen(false)}></div>
                    <div className="absolute right-0 mt-2 w-48 bg-white rounded-xl shadow-lg border border-slate-100 py-1 z-50 animate-in fade-in slide-in-from-top-2">
                      <div className="px-4 py-2 border-b border-slate-100 mb-1 flex items-center gap-2">
                        {user?.businessLogo && (
                          <img src={user.businessLogo} alt="Logo" className="w-8 h-8 rounded-full object-cover shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800 text-sm truncate">{user?.businessName || user?.name || 'Business Account'}</div>
                          <div className="text-xs text-slate-500 truncate">{user?.email || 'admin@business.com'}</div>
                        </div>
                      </div>
                      <button 
                        onClick={() => { setUserMenuOpen(false); navigate('/dashboard/settings'); }}
                        className="w-full text-left px-4 py-2 text-sm text-slate-600 hover:bg-slate-50 transition-colors flex items-center gap-2"
                      >
                        <Sliders className="w-4 h-4" /> Settings
                      </button>
                      <button 
                        onClick={() => { setUserMenuOpen(false); handleLogout(); }}
                        className="w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50 transition-colors flex items-center gap-2"
                      >
                        <LogIn className="rotate-180 w-4 h-4" /> Logout
                      </button>
                    </div>
                  </>
                )}
              </div>
              
            </div>
          </header>

          <main className="flex-1 no-pad-x px-4 py-4 md:px-0 md:py-0">
            {children || <Outlet />}
          </main>
        </div>
      </div>
    </div>
  );
}

export default App;








