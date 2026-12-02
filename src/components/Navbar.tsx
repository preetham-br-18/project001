import React, { useEffect, useState } from 'react';
import {
  Bell,
  ChevronDown,
  LogOut,
  User as UserIcon,
  Award,
  Trophy,
  Shield,
  Building2,
  Compass,
  CheckCheck,
  Briefcase,
  LayoutDashboard,
  Menu,
  X,
} from 'lucide-react';
import { AppNotification } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { dataService } from '../services/dataService';

export type ActiveTab =
  | 'home'
  | 'dashboard'
  | 'domains'
  | 'leaderboard'
  | 'career'
  | 'verify'
  | 'opportunities'
  | 'admin'
  | 'company'
  | 'profile';

interface NavbarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenAuth: (mode?: 'login' | 'register') => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onSelectTab,
  onOpenAuth,
}) => {
  const { user, isAdmin, logout } = useAuth();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [showNotifs, setShowNotifs] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (!user?.uid) {
      setNotifications([]);
      return;
    }
    const unsub = dataService.subscribeNotifications(user.uid, (list) => {
      setNotifications(list);
    });
    return () => unsub();
  }, [user?.uid]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const navItems: { id: ActiveTab; label: string; icon: React.ReactNode; show: boolean }[] = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: <LayoutDashboard className="w-4 h-4" />,
      show: Boolean(user && !isAdmin && user.role !== 'company'),
    },
    {
      id: 'admin',
      label: 'Admin Portal',
      icon: <Shield className="w-4 h-4" />,
      show: isAdmin,
    },
    {
      id: 'company',
      label: 'Recruiter Portal',
      icon: <Building2 className="w-4 h-4" />,
      show: Boolean(user && user.role === 'company'),
    },
    {
      id: 'domains',
      label: 'Domains',
      icon: <Compass className="w-4 h-4" />,
      show: true,
    },
    {
      id: 'leaderboard',
      label: 'Leaderboard',
      icon: <Trophy className="w-4 h-4" />,
      show: true,
    },
    {
      id: 'career',
      label: 'Career Kit',
      icon: <Award className="w-4 h-4" />,
      show: Boolean(user && user.role !== 'company'),
    },
    {
      id: 'opportunities',
      label: 'Opportunities',
      icon: <Briefcase className="w-4 h-4" />,
      show: Boolean(user),
    },
    {
      id: 'verify',
      label: 'Verify ID',
      icon: <Award className="w-4 h-4" />,
      show: true,
    },
  ];

  const handleMarkAllRead = async () => {
    if (!user?.uid) return;
    await dataService.markAllNotificationsAsRead(user.uid);
  };

  const handleMarkRead = async (id: string) => {
    await dataService.markNotificationAsRead(id);
  };

  return (
    <header className="sticky top-0 z-40 bg-white border-b border-[#E0DFDC] shadow-2xs no-print">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Brand matching Screenshot */}
        <button
          type="button"
          onClick={() =>
            onSelectTab(
              user ? (isAdmin ? 'admin' : user.role === 'company' ? 'company' : 'dashboard') : 'home'
            )
          }
          className="flex items-center gap-2.5 text-left cursor-pointer group"
        >
          <div className="w-9 h-9 rounded-lg bg-[#0A66C2] text-white font-extrabold text-sm flex items-center justify-center shadow-xs group-hover:bg-[#004182] transition-colors">
            VI
          </div>
          <span className="font-bold text-xl tracking-tight text-[#191919]">VirIntern</span>
          <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md border border-[#B8D4F1] bg-[#F0F7FF] text-[#0A66C2] text-[10px] font-bold tracking-wider uppercase">
            VIRTUAL
          </span>
        </button>

        {/* Desktop Nav */}
        <nav className="hidden lg:flex items-center gap-1">
          {navItems
            .filter((item) => item.show)
            .map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#EEF3F8] text-[#0A66C2] font-semibold'
                      : 'text-[#666666] hover:text-[#191919] hover:bg-slate-100'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
        </nav>

        {/* Right Controls */}
        <div className="flex items-center gap-2 sm:gap-3">
          {user ? (
            <>
              {/* Notifications Bell */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowNotifs(!showNotifs);
                    setShowUserMenu(false);
                  }}
                  className="relative p-2 rounded-full text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                  aria-label="Notifications"
                >
                  <Bell className="w-5 h-5" />
                  {unreadCount > 0 && (
                    <span className="absolute top-0.5 right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {showNotifs && (
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-xl border border-[#E0DFDC] shadow-xl overflow-hidden z-50 animate-scaleIn">
                    <div className="px-4 py-3 border-b border-[#E0DFDC] flex items-center justify-between bg-slate-50">
                      <span className="font-semibold text-sm text-[#191919]">
                        Notifications ({unreadCount} unread)
                      </span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={handleMarkAllRead}
                          className="text-xs font-medium text-[#0A66C2] hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                      {notifications.length === 0 ? (
                        <div className="p-6 text-center text-sm text-slate-500">
                          No notifications yet.
                        </div>
                      ) : (
                        notifications.slice(0, 15).map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => handleMarkRead(n.id)}
                            className={`w-full text-left p-3.5 hover:bg-slate-50 transition-colors cursor-pointer ${
                              !n.isRead ? 'bg-blue-50/40' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-semibold text-[#191919]">{n.title}</p>
                              {!n.isRead && (
                                <span className="w-2 h-2 rounded-full bg-[#0A66C2] shrink-0 mt-1" />
                              )}
                            </div>
                            <p className="text-xs text-[#666666] mt-1 leading-relaxed">
                              {n.message}
                            </p>
                            <p className="text-[10px] text-slate-400 mt-1">
                              {new Date(n.createdAt).toLocaleString()}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* User Avatar Menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(!showUserMenu);
                    setShowNotifs(false);
                  }}
                  className="flex items-center gap-1.5 p-1 rounded-full hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  <div className="w-8 h-8 rounded-full bg-slate-200 border border-[#E0DFDC] flex items-center justify-center overflow-hidden text-slate-600">
                    {user.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt={user.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <UserIcon className="w-4 h-4" />
                    )}
                  </div>
                  <ChevronDown className="w-4 h-4 text-slate-500 hidden sm:block" />
                </button>

                {showUserMenu && (
                  <div className="absolute right-0 mt-2 w-64 bg-white rounded-xl border border-[#E0DFDC] shadow-xl overflow-hidden z-50 animate-scaleIn">
                    <div className="p-4 border-b border-[#E0DFDC] bg-slate-50">
                      <p className="font-semibold text-sm text-[#191919] truncate">
                        {user.name}
                      </p>
                      <p className="text-xs text-[#666666] truncate">{user.email}</p>
                      <span className="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-blue-100 text-[#0A66C2]">
                        {isAdmin ? 'Admin' : user.role}
                      </span>
                    </div>
                    <div className="p-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTab('profile');
                          setShowUserMenu(false);
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                      >
                        <UserIcon className="w-4 h-4 text-slate-500" />
                        <span>Profile & Settings</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowUserMenu(false);
                          logout();
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                      >
                        <LogOut className="w-4 h-4" />
                        <span>Sign Out</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="px-3.5 py-2 text-sm font-semibold text-[#0A66C2] hover:bg-[#EEF3F8] rounded-full transition-colors cursor-pointer"
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('register')}
                className="px-4 py-2 text-sm font-semibold bg-[#0A66C2] hover:bg-[#004182] text-white rounded-full transition-colors shadow-xs cursor-pointer"
              >
                Join Free
              </button>
            </div>
          )}

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
            aria-label="Toggle menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-[#E0DFDC] bg-white px-4 py-3 space-y-1 animate-fadeIn">
          {navItems
            .filter((item) => item.show)
            .map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium cursor-pointer ${
                    active
                      ? 'bg-[#EEF3F8] text-[#0A66C2] font-semibold'
                      : 'text-[#666666] hover:bg-slate-50'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
        </div>
      )}
    </header>
  );
};
