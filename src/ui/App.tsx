import { useEffect, useState } from 'preact/hooks';
import { isSimMode } from '../ble';
import { Home } from './Home';
import { ProbePage } from '../pages/ProbePage';
import { BenchPage } from '../pages/BenchPage';
import { WorkoutsPage } from '../pages/WorkoutsPage';
import { RidePage } from '../pages/RidePage';
import { RidesPage } from '../pages/RidesPage';
import { BuilderPage } from '../pages/BuilderPage';
import { AdvancedPage } from '../pages/AdvancedPage';
import { installLeaveGuard } from './leaveWarning';
import { decodeId } from './links';

function useHashRoute(): string {
  const [route, setRoute] = useState(location.hash.replace(/^#/, '') || '/');
  useEffect(() => {
    // A page with something to lose (a ride, unsaved builder work) can veto in-app navigation.
    return installLeaveGuard(() => setRoute(location.hash.replace(/^#/, '') || '/'));
  }, []);
  return route;
}

export function App() {
  const route = useHashRoute();
  let page;
  const ride = /^\/ride\/(.+)$/.exec(route);
  const build = /^\/build\/(new|edit|copy)(?:\/(.+))?$/.exec(route);
  if (ride) page = <RidePage key={ride[1]} id={decodeId(ride[1])} />;
  else if (build) {
    const id = build[2] ? decodeId(build[2]) : undefined;
    const mode = build[1] === 'new' || !id ? { kind: 'new' as const } : { kind: build[1] as 'edit' | 'copy', id };
    page = <BuilderPage key={route} mode={mode} />;
  } else switch (route) {
    case '/probe': page = <ProbePage />; break;
    case '/bench': page = <BenchPage />; break;
    case '/workouts': page = <WorkoutsPage />; break;
    case '/rides': page = <RidesPage />; break;
    case '/advanced': page = <AdvancedPage />; break;
    default: page = <Home />;
  }
  return (
    <>
      <header class="top">
        <h1>OpenCycle</h1>
        <nav>
          <a href="#/">Home</a>
          <a href="#/workouts">Workouts</a>
          <a href="#/rides">Rides</a>
          <a href="#/probe">Probe</a>
          <a href="#/bench">Bench test</a>
          <a href="#/advanced">Advanced</a>
        </nav>
        {isSimMode() && <span class="sim">SIMULATOR MODE</span>}
      </header>
      <main>{page}</main>
    </>
  );
}
