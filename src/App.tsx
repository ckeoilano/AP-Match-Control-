import { useEffect, useState } from 'react';
import { AuthProvider } from './contexts/AuthContext';
import { TournamentProvider } from './contexts/TournamentContext';
import { parseRoute, type AppRoute } from './lib/routing';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AuthPage } from './pages/AuthPage';
import { CheckInPage } from './pages/CheckInPage';
import { HandlerConsolePage } from './pages/HandlerConsolePage';
import { LiveBoardPage } from './pages/LiveBoardPage';
import { PortalHomePage } from './pages/PortalHomePage';
import { PublicSchedulePage } from './pages/PublicSchedulePage';
import { TournamentPublicPage } from './pages/TournamentPublicPage';
import { UmpireScoringPage } from './pages/UmpireScoringPage';

function RouterView() {
  const [route, setRoute] = useState<AppRoute>(() => parseRoute());

  useEffect(() => {
    const onPop = () => setRoute(parseRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  switch (route.view) {
    case 'portal':
      return <PortalHomePage />;
    case 'auth':
      return <AuthPage />;
    case 'admin':
      return <AdminDashboardPage initialTab={route.tab} />;
    case 'tournament-public':
      return <TournamentPublicPage slug={route.slug} initialSection={route.section} />;
    case 'tournament-schedule':
      return <PublicSchedulePage slug={route.slug} />;
    case 'tournament-board':
      return <LiveBoardPage slug={route.slug} />;
    case 'tournament-checkin':
      return <CheckInPage slug={route.slug} token={route.token} />;
    case 'tournament-umpire':
      return (
        <UmpireScoringPage
          slug={route.slug}
          token={route.token}
          umpireId={route.umpireId}
        />
      );
    case 'tournament-handler':
      return (
        <HandlerConsolePage
          slug={route.slug}
          token={route.token}
          initialTab={route.tab}
        />
      );
    case 'tournament-admin':
      return <AdminDashboardPage slug={route.slug} initialTab={route.tab} />;
  }
}

export default function App() {
  return (
    <AuthProvider>
      <TournamentProvider>
        <RouterView />
      </TournamentProvider>
    </AuthProvider>
  );
}
