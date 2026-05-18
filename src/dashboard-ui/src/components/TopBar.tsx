import { useStore } from '../lib/store';

export default function TopBar() {
  const session = useStore((s) => s.session);
  const connected = useStore((s) => s.connected);
  const sessionEnded = useStore((s) => s.sessionEnded);
  const issues = useStore((s) => s.issues);
  const stats = useStore((s) => s.stats);
  const lastReportPath = useStore((s) => s.lastReportPath);

  const liveColor = !connected ? 'bg-neutral-600' : sessionEnded ? 'bg-neutral-500' : session ? 'bg-red-500 animate-pulse' : 'bg-neutral-600';
  const liveLabel = !connected ? 'DISCONNECTED' : sessionEnded ? 'ENDED' : session ? 'LIVE' : 'IDLE';

  const reportUrl = session ? `/api/session/${session.id}/report` : null;
  const reportMdUrl = session ? `/api/session/${session.id}/report.md` : null;

  return (
    <header className="flex items-center gap-4 px-4 py-2 border-b border-neutral-800 bg-neutral-900/80">
      <div className="font-bold text-lg tracking-tight">AI-QA</div>
      <div className="text-neutral-400 text-sm">
        {session ? (
          <>
            <span className="text-neutral-500">session</span>{' '}
            <span className="font-mono text-neutral-200">{session.id}</span>
            <span className="text-neutral-500"> · </span>
            <span className="text-neutral-200">{session.targetUrl}</span>
          </>
        ) : (
          <span>no active session</span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <span className={`inline-block w-2 h-2 rounded-full ${liveColor}`} />
        <span className="text-xs font-mono text-neutral-400">{liveLabel}</span>
      </div>
      <div className="flex-1" />
      <div className="flex items-center gap-4 text-sm">
        <span className="text-neutral-400">
          issues: <span className="text-neutral-100 font-mono">{issues.length}</span>
        </span>
        <span className="text-neutral-400">
          clicks: <span className="text-neutral-100 font-mono">{stats.totalClicks}</span>
        </span>
        <span className="text-neutral-400">
          pages: <span className="text-neutral-100 font-mono">{stats.totalNavigations}</span>
        </span>
      </div>
      {session && (lastReportPath || sessionEnded) && reportUrl && reportMdUrl && (
        <div className="flex gap-2">
          <a
            href={reportUrl}
            download={`${session.id}.json`}
            className="px-3 py-1 text-xs bg-blue-600 hover:bg-blue-500 rounded"
          >
            report.json
          </a>
          <a
            href={reportMdUrl}
            download={`${session.id}.md`}
            className="px-3 py-1 text-xs bg-blue-600 hover:bg-blue-500 rounded"
          >
            report.md
          </a>
        </div>
      )}
    </header>
  );
}
