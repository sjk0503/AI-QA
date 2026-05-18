import { useState } from 'react';
import { useStore } from '../lib/store';
import IssueDetail from './IssueDetail';
import type { Issue, IssueSeverity } from '../lib/types';

const sevOrder: Record<IssueSeverity, number> = { critical: 0, major: 1, minor: 2 };
const sevPill: Record<IssueSeverity, string> = {
  critical: 'bg-red-500/20 text-red-300 border-red-500/40',
  major: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/40',
  minor: 'bg-neutral-500/20 text-neutral-300 border-neutral-500/40',
};

const hh = (ts: number): string => new Date(ts).toLocaleTimeString('en-GB', { hour12: false });

export default function IssueList() {
  const issues = useStore((s) => s.issues);
  const observations = useStore((s) => s.observations);
  const session = useStore((s) => s.session);
  const [selected, setSelected] = useState<Issue | null>(null);

  const sorted = [...issues].sort((a, b) => {
    const d = sevOrder[a.severity] - sevOrder[b.severity];
    return d !== 0 ? d : b.loggedAt - a.loggedAt;
  });

  return (
    <>
      <div className="h-full flex flex-col">
        <div className="px-4 py-2 border-b border-neutral-800 text-xs uppercase tracking-wider text-neutral-500 flex justify-between">
          <span>Issues ({issues.length})</span>
          {observations.length > 0 && (
            <span className="text-neutral-600">· {observations.length} observations</span>
          )}
        </div>
        <div className="flex-1 overflow-auto">
          {sorted.length === 0 ? (
            <div className="px-4 py-3 text-xs text-neutral-600 italic">no issues logged yet</div>
          ) : (
            sorted.map((issue) => (
              <button
                key={issue.id}
                onClick={() => setSelected(issue)}
                className="w-full text-left px-4 py-2 border-b border-neutral-800/50 hover:bg-neutral-900 flex items-start gap-2 text-sm"
              >
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded border ${sevPill[issue.severity]} uppercase tracking-wider shrink-0 font-mono`}
                >
                  {issue.severity}
                </span>
                <span className="flex-1 min-w-0">
                  <div className="text-neutral-100 truncate">{issue.title}</div>
                  <div className="text-xs text-neutral-500 font-mono">{hh(issue.loggedAt)}</div>
                </span>
              </button>
            ))
          )}
          {observations.length > 0 && (
            <div className="mt-2">
              <div className="px-4 py-2 border-b border-neutral-800 text-xs uppercase tracking-wider text-neutral-500">
                Observations
              </div>
              {observations.map((obs) => (
                <div
                  key={obs.id}
                  className="px-4 py-2 border-b border-neutral-800/50 text-sm text-neutral-300 flex items-start gap-2"
                >
                  <span className="text-cyan-400 text-xs shrink-0 mt-0.5">◦</span>
                  <span className="flex-1 min-w-0">
                    {obs.tag && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded border border-cyan-500/40 text-cyan-300 font-mono mr-2 uppercase">
                        {obs.tag}
                      </span>
                    )}
                    <span className="text-neutral-200">{obs.note}</span>
                    <div className="text-xs text-neutral-500 font-mono">{hh(obs.loggedAt)}</div>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {selected && session && (
        <IssueDetail issue={selected} sessionId={session.id} onClose={() => setSelected(null)} />
      )}
    </>
  );
}
