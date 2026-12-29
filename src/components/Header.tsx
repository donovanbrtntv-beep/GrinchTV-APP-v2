import { Menu, Search, Settings, User, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AppTab, SessionState } from '../types';
import { GrinchLogo } from './GrinchLogo';

interface HeaderProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onOpenSearch: () => void;
  session: SessionState | null;
  onOpenSession: () => void;
  onOpenSettings: () => void;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string }> = [
  { id: 'home', label: 'Accueil' },
  { id: 'movies', label: 'Films' },
  { id: 'series', label: 'Séries' },
  { id: 'animes', label: 'Animés' },
  { id: 'tv', label: 'TV en direct' },
  { id: 'watchlist', label: 'Ma liste' },
];

export function Header({
  activeTab,
  onSelectTab,
  onOpenSearch,
  session,
  onOpenSession,
  onOpenSettings,
}: HeaderProps) {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMobileOpen(false);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [mobileOpen]);

  const handleNav = (tab: AppTab) => {
    onSelectTab(tab);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <header
      className={`fixed top-0 inset-x-0 z-40 pt-[env(safe-area-inset-top)] transition-colors duration-200 ${
        scrolled || mobileOpen
          ? 'bg-[#070907]/95 backdrop-blur-md border-b border-[#1f271f]'
          : 'bg-gradient-to-b from-[#070907]/90 via-[#070907]/45 to-transparent'
      }`}
    >
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Brand mark */}
        <button
          type="button"
          onClick={() => handleNav('home')}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 group focus-visible:rounded-md"
        >
          <GrinchLogo size="md" />
          <span className="font-display text-xl font-bold tracking-tight text-[#f3f5f1] group-hover:text-[#65c429] transition-colors">
            GrinchTV
          </span>
        </button>

        {/* Zone 2: 5 concise single-line navigation links */}
        <nav className="hidden md:flex items-center gap-7" aria-label="Navigation principale">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`relative py-1 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                  isActive
                    ? 'text-[#f3f5f1]'
                    : 'text-[#a3ada2] hover:text-[#f3f5f1]'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    className="absolute inset-x-0 -bottom-1 h-[2px] bg-[#65c429] rounded-full"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Session & Primary action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center justify-center h-9 w-9 rounded-lg bg-[#111611] border border-[#1f271f] text-[#a8b2a7] hover:text-white hover:bg-[#182018] transition-colors shrink-0"
            aria-label="Paramètres"
            title="Paramètres"
          >
            <Settings className="h-4 w-4 shrink-0" />
          </button>

          <button
            type="button"
            onClick={onOpenSession}
            className={`inline-flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              session
                ? 'bg-[#121c10] border-[#65c429]/45 text-[#e8f4e5] hover:bg-[#192816]'
                : 'bg-[#111611] border-[#1f271f] text-[#c5cfc4] hover:text-white hover:bg-[#182018]'
            }`}
            aria-label={session ? `Session ${session.username}` : 'Se connecter'}
          >
            <User className={`h-4 w-4 shrink-0 ${session ? 'text-[#65c429]' : ''}`} />
            <span className="hidden sm:inline max-w-[120px] truncate">
              {session ? session.username : 'Session'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenSearch}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-[#65c429] text-[#071104] hover:bg-[#74d338] transition-colors whitespace-nowrap shrink-0"
          >
            <Search className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">Rechercher</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="md:hidden inline-flex items-center justify-center h-10 w-10 rounded-lg text-[#f3f5f1] hover:bg-[#151b15] transition-colors"
            aria-label={mobileOpen ? 'Fermer le menu' : 'Ouvrir le menu'}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          className="md:hidden border-t border-[#1f271f] bg-[#070907] px-4 py-3 flex flex-col gap-1"
          aria-label="Navigation mobile"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`text-left px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-[#151b15] text-[#65c429]'
                    : 'text-[#d4dcd3] hover:bg-[#111611]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      )}
    </header>
  );
}
