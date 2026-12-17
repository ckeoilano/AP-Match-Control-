import React, { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { navigate, tournamentBasePath } from '../lib/routing';
import { useAuth } from '../contexts/AuthContext';
import type { Tournament } from '../types/database';

interface NavbarProps {
  tournament?: Tournament | null;
  dark?: boolean;
  activeSection?: string;
}

export const Navbar: React.FC<NavbarProps> = ({ tournament, dark: _dark = false, activeSection }) => {
  const { isSuperAdmin, hasTournamentAccess } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const base = tournament ? tournamentBasePath(tournament.slug) : '';
  const isStaffView = activeSection === 'admin' || activeSection === 'handler' || activeSection === 'umpire';

  const links = tournament
    ? activeSection === 'umpire'
      ? [
          { label: 'Schedule', href: `${base || '/'}`, section: 'schedule' },
          { label: 'Live Board', href: `${base}/board`, section: 'board' },
          { label: 'Standings', href: `${base || '/'}#standings`, section: 'standings' },
        ]
      : [
          { label: 'Schedule', href: `${base || '/'}`, section: 'schedule' },
          { label: 'Live Board', href: `${base}/board`, section: 'board' },
          { label: 'Standings', href: `${base || '/'}#standings`, section: 'standings' },
          { label: 'Check-In', href: `${base}/checkin`, section: 'checkin' },
        ]
    : [
        { label: 'Tournaments', href: '/#tournaments', section: 'tournaments' },
        { label: 'Operations', href: '/#operations', section: 'operations' },
        { label: 'Scoring', href: '/#scoring', section: 'scoring' },
      ];

  const canHandleTournament =
    Boolean(tournament) &&
    hasTournamentAccess(tournament!.id, ['Tournament Handler', 'Match Control', 'Head Umpire']);

  const primaryAction = tournament
    ? activeSection === 'umpire'
      ? { label: 'Live Board', href: `${base}/board` }
      : isSuperAdmin
        ? { label: 'Organizer Console', href: `${base}/organizer` }
        : canHandleTournament && !isStaffView
          ? { label: 'Handler Console', href: `${base}/handler` }
          : { label: 'Live Board', href: `${base}/board` }
    : isSuperAdmin
      ? { label: 'Organizer Console', href: '/organizer' }
      : { label: 'Browse Tournaments', href: '/#tournaments' };

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    setMobileOpen(false);
    if (href.includes('#')) {
      const [pathPart, hashPart] = href.split('#');
      const targetPath = pathPart || '/';
      if (
        window.location.pathname === targetPath ||
        (targetPath === '/' && window.location.pathname === '/')
      ) {
        e.preventDefault();
        const el = document.getElementById(hashPart);
        if (el) el.scrollIntoView({ behavior: 'smooth' });
        return;
      }
    }
    e.preventDefault();
    navigate(href);
  };

  return (
    <header className="no-print sticky top-0 z-40 h-[72px] w-full border-b border-[#B1E4E3]/25 bg-[#127475]/85 text-[#FFFFFF] backdrop-blur-xl transition-colors">
      <div className="mx-auto flex h-full max-w-[1180px] items-center justify-between gap-8 px-4 md:px-5">
        {/* Zone 1: Brand Mark + Wordmark */}
        <a
          href="/"
          onClick={(e) => handleLinkClick(e, '/')}
          className="inline-flex items-center gap-2.5 font-display text-xl md:text-2xl font-semibold tracking-[-0.04em] text-[#FFFFFF] whitespace-nowrap shrink-0"
        >
          <span className="inline-flex h-9 w-9 items-center justify-center overflow-hidden shrink-0">
            <img
              src="/assets/aistudio/AP_PICKLEBALL_82523bbe.png"
              alt="Arena Pro"
              className="h-full w-full object-contain scale-[1.45] mix-blend-screen"
            />
          </span>
          <span>{tournament ? tournament.name : 'ARENA PRO'}</span>
        </a>

        {/* Zone 2: Clean Single-Line Nav Links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
          {links.map((item) => {
            const isActive = activeSection === item.section;
            return (
              <a
                key={item.label}
                href={item.href}
                onClick={(e) => handleLinkClick(e, item.href)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                  isActive
                    ? 'border-[#E4FF1A] text-[#FFFFFF]'
                    : 'border-transparent text-[#E4FFE6]/85 hover:text-[#FFFFFF]'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: Primary Chartreuse Pill CTA */}
        <div className="hidden md:flex items-center shrink-0">
          <button
            type="button"
            onClick={() => navigate(primaryAction.href)}
            className="h-10 rounded-full bg-[#E4FF1A] px-5 text-sm font-semibold text-[#272838] transition-transform duration-150 hover:scale-[1.02] active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {primaryAction.label}
          </button>
        </div>

        {/* Mobile Menu Trigger */}
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          aria-label="Toggle navigation menu"
          className="md:hidden flex h-11 w-11 items-center justify-center rounded-full border border-[#B1E4E3]/35 text-[#FFFFFF]"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-b border-[#B1E4E3]/25 bg-[#127475]/95 text-[#FFFFFF] backdrop-blur-xl px-5 py-5 space-y-3">
          <div className="flex flex-col space-y-2">
            {links.map((item) => (
              <a
                key={item.label}
                href={item.href}
                onClick={(e) => handleLinkClick(e, item.href)}
                className="py-2 text-base font-medium"
              >
                {item.label}
              </a>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              navigate(primaryAction.href);
            }}
            className="w-full h-11 rounded-full bg-[#E4FF1A] px-6 text-sm font-semibold text-[#272838]"
          >
            {primaryAction.label}
          </button>
        </div>
      )}
    </header>
  );
};
