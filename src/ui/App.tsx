import { useEffect, useState } from 'preact/hooks';
import { isSimMode } from '../ble';
import { Home } from './Home';
import { ProbePage } from '../pages/ProbePage';
import { BenchPage } from '../pages/BenchPage';

function useHashRoute(): string {
  const [route, setRoute] = useState(location.hash.replace(/^#/, '') || '/');
  useEffect(() => {
    const on = () => setRoute(location.hash.replace(/^#/, '') || '/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export function App() {
  const route = useHashRoute();
  let page;
  switch (route) {
    case '/probe': page = <ProbePage />; break;
    case '/bench': page = <BenchPage />; break;
    default: page = <Home />;
  }
  return (
    <>
      <header class="top">
        <h1>OpenCycle</h1>
        <nav>
          <a href="#/">Home</a>
          <a href="#/probe">Probe</a>
          <a href="#/bench">Bench test</a>
        </nav>
        {isSimMode() && <span class="sim">SIMULATOR MODE</span>}
      </header>
      <main>{page}</main>
    </>
  );
}
