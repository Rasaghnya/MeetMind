import { useState, type ReactNode } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  PlusSquare,
  CheckSquare,
  GitBranch,
  HelpCircle,
  History,
  BarChart3,
  Settings,
  Calendar,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/meetings/new', label: 'New Analysis', icon: PlusSquare },
  { to: '/calendar', label: 'Calendar', icon: Calendar },
  { to: '/action-items', label: 'Action Items', icon: CheckSquare },
  { to: '/decisions', label: 'Decisions', icon: GitBranch },
  { to: '/unresolved', label: 'Unresolved', icon: HelpCircle },
  { to: '/history', label: 'Meeting History', icon: History },
  { to: '/evaluation', label: 'Evaluation', icon: BarChart3 },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function getBreadcrumb(pathname: string): string {
  if (pathname === '/') return 'Workspace / Dashboard';
  if (pathname === '/meetings/new') return 'Workspace / New Meeting Analysis';
  if (/^\/meetings\/\d+\/transcript/.test(pathname)) return 'Meetings / Transcript Viewer';
  if (/^\/meetings\/\d+\/analysis/.test(pathname)) return 'Meetings / Analysis Report';
  if (pathname === '/calendar') return 'Workspace / Google Calendar';
  if (pathname === '/action-items') return 'Workspace / Action Items';
  if (pathname === '/decisions') return 'Workspace / Decision Tracking';
  if (pathname === '/unresolved') return 'Workspace / Unresolved Discussions';
  if (pathname === '/history') return 'Workspace / Meeting History';
  if (pathname === '/evaluation') return 'Workspace / Evaluation';
  if (pathname === '/settings') return 'Workspace / Settings';
  return 'MeetMind';
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout, calendarConnected } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate('/auth');
  };

  const breadcrumb = getBreadcrumb(location.pathname);

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5">
        <Link to="/" className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
          MeetMind
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label="Primary navigation">
        <ul className="space-y-0.5">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <div className="border-t border-slate-200 p-4">
        <div className="mb-3">
          <p className="truncate text-sm font-medium text-slate-900">{user?.full_name}</p>
          <p className="truncate text-xs text-slate-500">{user?.email}</p>
          <p className="mt-1 text-xs text-slate-500">
            Calendar: <span className={calendarConnected ? 'text-emerald-700 font-medium' : 'text-slate-600'}>
              {calendarConnected ? 'Connected' : 'Not connected'}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 border-r border-slate-200 bg-white lg:fixed lg:inset-y-0 lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileOpen(false)} />
          <aside className="fixed inset-y-0 left-0 z-50 w-64 border-r border-slate-200 bg-white">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="truncate text-sm font-medium text-slate-600">{breadcrumb}</span>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <Link
              to="/meetings/new"
              className="inline-flex items-center rounded-lg bg-indigo-800 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-900 whitespace-nowrap shrink-0"
            >
              New Analysis
            </Link>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
