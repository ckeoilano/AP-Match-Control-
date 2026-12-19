export type AppRoute =
  | { view: 'portal' }
  | { view: 'auth' }
  | { view: 'admin'; tab?: string }
  | { view: 'tournament-public'; slug: string; section?: string }
  | { view: 'tournament-schedule'; slug: string }
  | { view: 'tournament-board'; slug: string }
  | { view: 'tournament-checkin'; slug: string; token?: string }
  | { view: 'tournament-umpire'; slug: string; token?: string; umpireId?: string }
  | { view: 'tournament-handler'; slug: string; token?: string; tab?: string }
  | { view: 'tournament-admin'; slug: string; tab?: string };

const RESERVED_SUBDOMAINS = new Set(['www', 'admin', 'organizer', 'app', 'api', 'portal', 'localhost']);

const HOSTING_DOMAIN_SUFFIXES = [
  '.run.app',
  '.vercel.app',
  '.web.app',
  '.firebaseapp.com',
  '.netlify.app',
  '.pages.dev',
  '.github.io',
  '.hostingersite.com',
  '.googleusercontent.com',
  '.fly.dev',
  '.railway.app',
  '.onrender.com',
];

function safeDecodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Extracts a tournament subdomain when hosted on a multi-tenant wildcard domain
 * (e.g. manila-open.rallypoint.app). Returns null on localhost, IP addresses,
 * Cloud Run preview hosts (*.run.app), or common hosting preview URLs without custom domains.
 */
export function detectTournamentSubdomain(hostname: string = window.location.hostname): string | null {
  const cleanHost = hostname.toLowerCase().split(':')[0];
  if (
    !cleanHost ||
    cleanHost === 'localhost' ||
    /^\d+\.\d+\.\d+\.\d+$/.test(cleanHost) ||
    HOSTING_DOMAIN_SUFFIXES.some((suffix) => cleanHost.endsWith(suffix))
  ) {
    return null;
  }
  const parts = cleanHost.split('.');
  if (parts.length < 3) return null;
  const sub = parts[0];
  if (RESERVED_SUBDOMAINS.has(sub)) return null;
  return sub;
}

export function buildTournamentSubdomainUrl(subdomain: string): string {
  const { protocol, hostname, port } = window.location;
  const cleanHost = hostname.toLowerCase();
  if (
    cleanHost === 'localhost' ||
    /^\d+\.\d+\.\d+\.\d+$/.test(cleanHost) ||
    HOSTING_DOMAIN_SUFFIXES.some((suffix) => cleanHost.endsWith(suffix))
  ) {
    return `${window.location.origin}/t/${subdomain}`;
  }
  const parts = cleanHost.split('.');
  const baseDomain = parts.length >= 3 ? parts.slice(1).join('.') : cleanHost;
  const portSuffix = port ? `:${port}` : '';
  return `${protocol}//${subdomain}.${baseDomain}${portSuffix}`;
}

export function parseRoute(pathname: string = window.location.pathname, search: string = window.location.search): AppRoute {
  const params = new URLSearchParams(search);
  const path = pathname.replace(/\/+$/, '') || '/';
  const segments = path.split('/').filter(Boolean);
  const subdomainSlug = detectTournamentSubdomain();

  // Path-scoped routes take precedence even if a hosting hostname resembles a subdomain
  if (segments[0] === 'login' || segments[0] === 'auth') return { view: 'auth' };
  if (segments[0] === 'organizer' || segments[0] === 'admin') {
    return { view: 'admin', tab: segments[1] };
  }
  if (segments[0] === 't' && segments[1]) {
    const slug = safeDecodeSegment(segments[1]);
    const sub = segments[2];
    if (sub === 'schedule') return { view: 'tournament-schedule', slug };
    if (sub === 'board') return { view: 'tournament-board', slug };
    if (sub === 'checkin') {
      return { view: 'tournament-checkin', slug, token: params.get('token') ?? undefined };
    }
    if (sub === 'umpire') {
      return {
        view: 'tournament-umpire',
        slug,
        token: params.get('token') ?? undefined,
        umpireId: params.get('umpire') ?? undefined,
      };
    }
    if (sub === 'handler') {
      return {
        view: 'tournament-handler',
        slug,
        token: params.get('token') ?? undefined,
        tab: segments[3],
      };
    }
    if (sub === 'organizer' || sub === 'admin') {
      return { view: 'tournament-admin', slug, tab: segments[3] };
    }
    return { view: 'tournament-public', slug, section: sub };
  }

  // Subdomain-scoped environment (tournament-a.example.com)
  if (subdomainSlug) {
    const subAction = segments[0];
    if (subAction === 'schedule') return { view: 'tournament-schedule', slug: subdomainSlug };
    if (subAction === 'board') return { view: 'tournament-board', slug: subdomainSlug };
    if (subAction === 'checkin') {
      return { view: 'tournament-checkin', slug: subdomainSlug, token: params.get('token') ?? undefined };
    }
    if (subAction === 'umpire') {
      return {
        view: 'tournament-umpire',
        slug: subdomainSlug,
        token: params.get('token') ?? undefined,
        umpireId: params.get('umpire') ?? undefined,
      };
    }
    if (subAction === 'handler') {
      return {
        view: 'tournament-handler',
        slug: subdomainSlug,
        token: params.get('token') ?? undefined,
        tab: segments[1],
      };
    }
    if (subAction === 'organizer' || subAction === 'admin') {
      return { view: 'tournament-admin', slug: subdomainSlug, tab: segments[1] };
    }
    return { view: 'tournament-public', slug: subdomainSlug, section: subAction };
  }

  return { view: 'portal' };
}

export function navigate(to: string): void {
  if (window.location.pathname + window.location.search === to) return;
  window.history.pushState({}, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function tournamentBasePath(slug: string): string {
  return detectTournamentSubdomain() ? '' : `/t/${slug}`;
}
