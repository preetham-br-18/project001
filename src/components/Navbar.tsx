import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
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
  Camera,
  Menu,
  X,
} from 'lucide-react';
import { AppNotification } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { dataService } from '../services/dataService';
import { UserAvatar } from './UserAvatar';
import { ProfilePhotoModal } from './ProfilePhotoUploader';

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
  const { user, isAdmin, logout, updateUserPhoto } = useAuth();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [showNotifs, setShowNotifs] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [photoModalOpen, setPhotoModalOpen] = useState(false);

  const notifsRef = useRef<HTMLDivElement | null>(null);
  const userMenuRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (showNotifs && notifsRef.current && !notifsRef.current.contains(target)) {
        setShowNotifs(false);
      }
      if (showUserMenu && userMenuRef.current && !userMenuRef.current.contains(target)) {
        setShowUserMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showNotifs, showUserMenu]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const navItems: { id: ActiveTab; label: string; icon: React.ReactNode; show: boolean }[] = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: <LayoutDashboard className="w-4 h-4 shrink-0" />,
      show: Boolean(user && !isAdmin && user.role !== 'company'),
    },
    {
      id: 'admin',
      label: 'Admin Portal',
      icon: <Shield className="w-4 h-4 shrink-0" />,
      show: isAdmin,
    },
    {
      id: 'company',
      label: 'Recruiter Portal',
      icon: <Building2 className="w-4 h-4 shrink-0" />,
      show: Boolean(user && user.role === 'company'),
    },
    {
      id: 'domains',
      label: 'Domains',
      icon: <Compass className="w-4 h-4 shrink-0" />,
      show: true,
    },
    {
      id: 'leaderboard',
      label: 'Leaderboard',
      icon: <Trophy className="w-4 h-4 shrink-0" />,
      show: true,
    },
    {
      id: 'career',
      label: 'Career Kit',
      icon: <Award className="w-4 h-4 shrink-0" />,
      show: Boolean(user && user.role !== 'company'),
    },
    {
      id: 'opportunities',
      label: 'Opportunities',
      icon: <Briefcase className="w-4 h-4 shrink-0" />,
      show: Boolean(user),
    },
    {
      id: 'verify',
      label: 'Verify ID',
      icon: <Award className="w-4 h-4 shrink-0" />,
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
    <>
      <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-slate-200/80 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Clean Brand Lockup */}
          <button
            type="button"
            onClick={() =>
              onSelectTab(
                user ? (isAdmin ? 'admin' : user.role === 'company' ? 'company' : 'dashboard') : 'home'
              )
            }
            className="flex items-center gap-2.5 text-left cursor-pointer group shrink-0"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#0A66C2] to-indigo-600 text-white font-extrabold text-sm flex items-center justify-center shadow-xs group-hover:shadow-md transition-shadow">
              VI
            </div>
            <span className="font-extrabold text-lg sm:text-xl tracking-tight text-slate-900 whitespace-nowrap">
              VirIntern
            </span>
          </button>

          {/* Desktop Navigation */}
          <nav className="hidden lg:flex items-center gap-1" aria-label="Primary navigation">
            {navItems
              .filter((item) => item.show)
              .map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectTab(item.id)}
                    className={`relative flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'text-[#0A66C2]'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="navbar-active-indicator"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-slate-100 -z-10"
                      />
                    )}
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                );
              })}
          </nav>

          {/* Right Controls */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {user ? (
              <>
                {/* Notifications Bell */}
                <div className="relative" ref={notifsRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setShowNotifs(!showNotifs);
                      setShowUserMenu(false);
                    }}
                    className="relative min-w-[40px] min-h-[40px] p-2 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer flex items-center justify-center"
                    aria-label="Notifications"
                  >
                    <Bell className="w-4 h-4" />
                    {unreadCount > 0 && (
                      <span className="absolute top-1 right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                        {unreadCount > 9 ? '9+' : unreadCount}
                      </span>
                    )}
                  </button>

                  <AnimatePresence>
                    {showNotifs && (
                      <motion.div
                        initial={{ opacity: 0, y: 6, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 4, scale: 0.97 }}
                        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                        className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden z-50"
                      >
                        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
                          <span className="font-bold text-xs text-slate-900 tabular-nums">
                            Notifications ({unreadCount} unread)
                          </span>
                          {unreadCount > 0 && (
                            <button
                              type="button"
                              onClick={handleMarkAllRead}
                              className="text-xs font-semibold text-[#0A66C2] hover:underline flex items-center gap-1 cursor-pointer"
                            >
                              <CheckCheck className="w-3.5 h-3.5" />
                              Mark all read
                            </button>
                          )}
                        </div>
                        <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                          {notifications.length === 0 ? (
                            <div className="p-6 text-center text-xs text-slate-500">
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
                                  <p className="text-xs font-semibold text-slate-900">{n.title}</p>
                                  {!n.isRead && (
                                    <span className="w-2 h-2 rounded-full bg-[#0A66C2] shrink-0 mt-1" />
                                  )}
                                </div>
                                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                                  {n.message}
                                </p>
                                <p className="text-[10px] text-slate-400 mt-1 tabular-nums">
                                  {new Date(n.createdAt).toLocaleString()}
                                </p>
                              </button>
                            ))
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* User Avatar Dropdown */}
                <div className="relative" ref={userMenuRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(!showUserMenu);
                      setShowNotifs(false);
                    }}
                    className="flex items-center gap-2 p-1 pr-2 rounded-full border border-slate-200/80 hover:border-slate-300 bg-white hover:bg-slate-50 transition-colors cursor-pointer"
                    aria-label="Open account menu"
                  >
                    <UserAvatar name={user.name} photoURL={user.photoURL} size="sm" />
                    <span className="hidden md:inline text-xs font-semibold text-slate-800 max-w-[110px] truncate">
                      {user.name}
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-500 hidden sm:block" />
                  </button>

                  <AnimatePresence>
                    {showUserMenu && (
                      <motion.div
                        initial={{ opacity: 0, y: 6, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 4, scale: 0.97 }}
                        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                        className="absolute right-0 mt-2 w-68 bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden z-50"
                      >
                        <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex items-center gap-3">
                          <UserAvatar
                            name={user.name}
                            photoURL={user.photoURL}
                            size="md"
                            onEditClick={() => {
                              setShowUserMenu(false);
                              setPhotoModalOpen(true);
                            }}
                            editLabel="Update profile photo"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-xs text-slate-900 truncate">
                              {user.name}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
                            <span className="inline-block mt-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-blue-50 text-[#0A66C2] border border-blue-200/70">
                              {isAdmin ? 'Admin' : user.role}
                            </span>
                          </div>
                        </div>
                        <div className="p-1.5 space-y-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              setShowUserMenu(false);
                              setPhotoModalOpen(true);
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
                          >
                            <Camera className="w-4 h-4 text-[#0A66C2]" />
                            <span>{user.photoURL ? 'Change Profile Photo' : 'Upload Profile Photo'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectTab('profile');
                              setShowUserMenu(false);
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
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
                            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 rounded-xl cursor-pointer"
                          >
                            <LogOut className="w-4 h-4" />
                            <span>Sign Out</span>
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:text-[#0A66C2] hover:bg-slate-100 rounded-full transition-colors cursor-pointer whitespace-nowrap"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('register')}
                  className="px-4 py-2 text-xs sm:text-sm font-semibold bg-[#0A66C2] hover:bg-[#004182] text-white rounded-full transition-colors shadow-xs cursor-pointer whitespace-nowrap"
                >
                  Join Free
                </button>
              </div>
            )}

            {/* Mobile Menu Toggle */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="lg:hidden min-w-[44px] min-h-[44px] p-2 rounded-xl text-slate-700 hover:bg-slate-100 cursor-pointer flex items-center justify-center"
              aria-label="Toggle menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Navigation Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18 }}
              className="lg:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-1 overflow-hidden"
            >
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
                      className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold cursor-pointer ${
                        active
                          ? 'bg-blue-50 text-[#0A66C2]'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {user && (
        <ProfilePhotoModal
          isOpen={photoModalOpen}
          onClose={() => setPhotoModalOpen(false)}
          currentPhotoUrl={user.photoURL}
          displayName={user.name}
          targetId={user.uid}
          mode="profile"
          onSaved={async (newUrl) => {
            await updateUserPhoto(newUrl);
          }}
        />
      )}
    </>
  );
};
