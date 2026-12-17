import React, { useState, useEffect } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { Activity, Users, Radio, Database, LogOut, Menu, X, ArrowLeft, KeyRound } from 'lucide-react';
import { toast } from 'react-hot-toast';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const userStr = localStorage.getItem('whiz-user');
    if (userStr) {
      const u = JSON.parse(userStr);
      if (!u.isSuperAdmin) {
        navigate('/dashboard'); // Kick non-admins out
      }
    }
  }, [navigate]);

  const handleLogout = () => {
    localStorage.removeItem('whiz-token');
    localStorage.removeItem('whiz-user');
    navigate('/auth');
    toast("God mode deactivated.", { icon: '🔒' });
  };

  const navItems = [
    { to: '/admin/overview', icon: <Activity className="w-5 h-5" />, label: 'Dashboard' },
    { to: '/admin/tenants', icon: <Users className="w-5 h-5" />, label: 'Tenants & Users' },
    { to: '/admin/broadcasts', icon: <Radio className="w-5 h-5" />, label: 'Email Broadcasts' },
    { to: '/admin/security', icon: <Database className="w-5 h-5" />, label: 'Security & Backups' },
    { to: '/admin/licenses', icon: <KeyRound className="w-5 h-5" />, label: 'Licenses & Checkout' },
  ];

  return (
    <div className="admin-shell min-h-screen bg-[#F3F4F6] text-slate-900 font-sans flex flex-col md:flex-row overflow-hidden relative">
      {/* Mobile Topbar */}
      <div className="md:hidden flex items-center justify-between p-4 bg-white/90 backdrop-blur-xl border-b border-slate-200 sticky top-0 z-50">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center font-bold text-white shadow-[0_4px_14px_rgba(16,185,129,0.35)]">G</div>
          <div className="text-white font-bold text-lg tracking-tight">Whiz<span className="text-emerald-400">Dash</span></div>
        </div>
        <button onClick={() => setMobileOpen(!mobileOpen)} className="p-2 text-slate-600 hover:text-slate-900 transition-colors">
          {mobileOpen ? <X /> : <Menu />}
        </button>
      </div>

      {/* Desktop Sidebar / Mobile Drawer */}
      <aside className={`fixed inset-y-0 left-0 z-40 w-64 bg-white border-r border-slate-200 shadow-[4px_0_24px_rgba(15,23,42,0.05)] transform transition-transform duration-300 ease-out md:relative md:translate-x-0 ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="p-7 hidden md:flex items-center gap-3 relative">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center font-bold text-white text-lg shadow-[0_8px_20px_rgba(16,185,129,0.35)]">G</div>
          <div>
            <div className="text-white font-bold text-xl tracking-tight leading-none">Whiz<span className="text-emerald-400">Dash</span></div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400 mt-1">Super Admin</p>
          </div>
        </div>

        <div className="px-5 py-2">
          <p className="text-[10px] uppercase font-bold text-slate-400 tracking-[0.18em] mb-3 ml-2">Main Menu</p>
          <nav className="space-y-1">
            {navItems.map(item => (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) => `flex items-center gap-3 px-4 py-3 rounded-xl text-[14px] transition-all duration-200 hover:translate-x-0.5 ${
                  isActive
                    ? 'bg-emerald-50 text-emerald-800 font-bold shadow-[inset_0_0_0_1px_rgba(16,185,129,0.28)]'
                    : 'text-slate-600 font-medium hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="absolute bottom-0 w-full p-5">
          <p className="text-[10px] uppercase font-bold text-slate-400 tracking-[0.18em] mb-3 ml-1">Account</p>
          <button
            onClick={() => navigate('/dashboard')}
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 hover:translate-x-0.5 transition-all mb-1.5"
          >
            <ArrowLeft className="w-5 h-5" /> Back to POS
          </button>

          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-rose-600 hover:bg-rose-50 transition-all"
          >
            <LogOut className="w-5 h-5" /> Logout
          </button>

          <div className="mt-6 bg-slate-50 border border-slate-200 rounded-2xl p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-emerald-700 flex items-center justify-center font-bold text-white text-sm shadow-[0_4px_14px_rgba(16,185,129,0.3)]">
              TM
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate">Administrator</div>
              <div className="text-[11px] text-slate-500 truncate">admin@whizpoint.app</div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 overflow-y-auto h-[calc(100vh-65px)] md:h-screen w-full relative">
        <div className="admin-enter max-w-[1400px] mx-auto p-4 md:p-8 lg:p-10">
          {children}
        </div>
      </main>

      {/* Mobile Overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-30 md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}
    </div>
  );
}
