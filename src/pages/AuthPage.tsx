import React, { useMemo, useState } from 'react';
import { ArrowLeft, Check, Copy, KeyRound, Mail, User } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTournament } from '../contexts/TournamentContext';
import { copyTextToClipboard } from '../lib/clipboard';
import { navigate, tournamentBasePath } from '../lib/routing';
import { Navbar } from '../components/Navbar';

export const AuthPage: React.FC = () => {
  const { signIn, signUp, user, profile, roles, isSuperAdmin, hasTournamentAccess, signOut } =
    useAuth();
  const { tournaments } = useTournament();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  const redirectTarget = useMemo(() => {
    const raw = new URLSearchParams(window.location.search).get('redirect') ?? '';
    return raw.startsWith('/') && !raw.startsWith('//') ? raw : null;
  }, []);

  const handlerTournaments = useMemo(
    () =>
      tournaments.filter((t) =>
        hasTournamentAccess(t.id, ['Tournament Handler', 'Match Control', 'Head Umpire'])
      ),
    [tournaments, hasTournamentAccess]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    if (mode === 'signin') {
      const res = await signIn(email.trim(), password);
      if (res.error) setError(res.error);
      else if (redirectTarget) navigate(redirectTarget);
    } else {
      if (!fullName.trim()) {
        setError('Full name is required.');
        setLoading(false);
        return;
      }
      const res = await signUp(email.trim(), password, fullName.trim());
      if (res.error) setError(res.error);
      else if (res.message) setNotice(res.message);
      else if (redirectTarget) navigate(redirectTarget);
    }
    setLoading(false);
  };

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
      <Navbar />
      <main className="mx-auto max-w-md px-4 py-14">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="inline-flex items-center gap-2 label-caps text-[#127475] hover:underline cursor-pointer mb-6"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Directory
        </button>

        {user ? (
          <div className="rounded-[28px] bg-[#E4FFE6] p-7 border border-[#CBE9D3] space-y-5">
            <h1 className="font-display text-4xl font-semibold tracking-[-0.04em]">
              Signed <span className="font-serif-accent">in</span>
            </h1>
            <div className="space-y-1.5 text-sm">
              <div className="font-semibold text-base">{profile?.full_name || user.email}</div>
              <div className="text-[#565A70]">{user.email}</div>
              <div className="flex items-center justify-between gap-2 rounded-[12px] bg-white/80 border border-[#CBE9D3] px-3 py-2 mt-2">
                <div className="font-mono-num text-[11px] text-[#565A70] break-all">
                  User ID: {profile?.id || user.id}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyTextToClipboard(profile?.id || user.id);
                    if (ok) {
                      setCopiedId(true);
                      setTimeout(() => setCopiedId(false), 2000);
                    }
                  }}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[#E4FFE6] border border-[#CBE9D3] px-2.5 text-[11px] font-semibold text-[#127475] cursor-pointer"
                >
                  {copiedId ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedId ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="pt-2 text-xs font-medium text-[#127475]">
                Roles:{' '}
                {roles.length > 0
                  ? roles.map((r) => r.role).join(', ')
                  : 'Authenticated User (share your User ID with the organizer for Handler access, or open a Handler link)'}
              </div>
            </div>
            <div className="flex flex-wrap gap-2.5 pt-2">
              {redirectTarget && (
                <button
                  type="button"
                  onClick={() => navigate(redirectTarget)}
                  className="h-11 rounded-full bg-[#E4FF1A] px-6 text-sm font-semibold text-[#272838] cursor-pointer"
                >
                  Continue to Handler Console
                </button>
              )}
              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => navigate('/organizer')}
                  className="h-11 rounded-full bg-[#E4FF1A] px-6 text-sm font-semibold text-[#272838] cursor-pointer"
                >
                  Open Organizer Console
                </button>
              )}
              {handlerTournaments.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => navigate(`${tournamentBasePath(t.slug)}/handler`)}
                  className="h-11 rounded-full bg-[#272838] px-5 text-sm font-semibold text-[#E4FF1A] cursor-pointer"
                >
                  Handler Console · {t.name}
                </button>
              ))}
              <button
                type="button"
                onClick={() => signOut()}
                className="h-11 rounded-full border border-[#CBE9D3] bg-white px-6 text-sm font-medium cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-[28px] bg-[#E4FFE6]/55 p-7 border border-[#CBE9D3]">
            <div className="flex items-center gap-1 rounded-full bg-white p-1 border border-[#CBE9D3] mb-6">
              <button
                type="button"
                onClick={() => {
                  setMode('signin');
                  setError(null);
                }}
                className={`flex-1 h-9 rounded-full text-xs font-semibold cursor-pointer ${
                  mode === 'signin' ? 'bg-[#272838] text-[#E4FF1A]' : 'text-[#565A70]'
                }`}
              >
                Staff Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                }}
                className={`flex-1 h-9 rounded-full text-xs font-semibold cursor-pointer ${
                  mode === 'signup' ? 'bg-[#272838] text-[#E4FF1A]' : 'text-[#565A70]'
                }`}
              >
                Create Account
              </button>
            </div>

            <h1 className="font-display text-4xl font-semibold leading-none tracking-[-0.04em]">
              {mode === 'signin' ? (
                <>
                  Operator <span className="font-serif-accent">access</span>
                </>
              ) : (
                <>
                  Staff <span className="font-serif-accent">registration</span>
                </>
              )}
            </h1>
            <p className="mt-2.5 text-sm text-[#565A70] leading-relaxed">
              Sign in to configure tournaments, import spreadsheets, and run live match control.
            </p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {mode === 'signup' && (
                <div>
                  <label className="block label-caps text-[#565A70] mb-1.5">Full Name</label>
                  <div className="relative">
                    <User className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#565A70]" />
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Alex Mendoza"
                      className="h-11 w-full rounded-full bg-white border border-[#CBE9D3] pl-10 pr-4 text-sm"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block label-caps text-[#565A70] mb-1.5">
                  Login User ID (Email)
                </label>
                <div className="relative">
                  <Mail className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#565A70]" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="director@club.org"
                    className="h-11 w-full rounded-full bg-white border border-[#CBE9D3] pl-10 pr-4 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block label-caps text-[#565A70] mb-1.5">Password</label>
                <div className="relative">
                  <KeyRound className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#565A70]" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="h-11 w-full rounded-full bg-white border border-[#CBE9D3] pl-10 pr-4 text-sm"
                  />
                </div>
              </div>

              {error && (
                <div className="rounded-[18px] bg-red-50 border border-red-200 px-4 py-2.5 text-xs font-semibold text-red-700">
                  {error}
                </div>
              )}

              {notice && (
                <div className="rounded-[18px] bg-[#E4FFE6] border border-[#CBE9D3] px-4 py-2.5 text-xs font-semibold text-[#127475]">
                  {notice}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full h-12 rounded-full bg-[#E4FF1A] text-sm font-semibold text-[#272838] cursor-pointer"
              >
                {loading
                  ? 'Please wait...'
                  : mode === 'signin'
                    ? 'Sign In to Console'
                    : 'Register Staff Account'}
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
};
