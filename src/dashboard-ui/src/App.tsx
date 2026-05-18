import { useEffect } from 'react';
import CurrentAction from './components/CurrentAction';
import IssueList from './components/IssueList';
import LivePreview from './components/LivePreview';
import Timeline from './components/Timeline';
import TopBar from './components/TopBar';
import { useStore } from './lib/store';
import { connectWebSocket } from './lib/ws';

const wsUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

export default function App() {
  const apply = useStore((s) => s.apply);
  const setConnected = useStore((s) => s.setConnected);
  const hydrate = useStore((s) => s.hydrate);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/session/current')
      .then((r) => r.json())
      .then((session) => {
        if (!cancelled) hydrate(session);
      })
      .catch(() => {});

    const disconnect = connectWebSocket(wsUrl, apply, setConnected);

    return () => {
      cancelled = true;
      disconnect();
    };
  }, [apply, setConnected, hydrate]);

  return (
    <div className="h-full flex flex-col bg-neutral-950 text-neutral-100 font-sans">
      <TopBar />
      <div className="flex-1 flex min-h-0">
        <div className="flex-1 flex flex-col border-r border-neutral-800 min-w-0">
          <LivePreview />
          <CurrentAction />
        </div>
        <div className="w-[420px] flex flex-col min-h-0">
          <div className="flex-1 min-h-0 border-b border-neutral-800">
            <Timeline />
          </div>
          <div className="h-1/2 min-h-0">
            <IssueList />
          </div>
        </div>
      </div>
    </div>
  );
}
