import type { Issue } from '../lib/types';

type Props = {
  issue: Issue;
  sessionId: string;
  onClose: () => void;
};

const hh = (ts: number): string => new Date(ts).toLocaleString('en-GB', { hour12: false });

export default function IssueDetail({ issue, sessionId, onClose }: Props) {
  const screenshotUrl = issue.screenshotPath
    ? `/api/screenshots/${encodeURIComponent(sessionId)}/${encodeURIComponent(
        issue.screenshotPath.split(/[\\/]/).pop() ?? '',
      )}`
    : null;

  return (
    <div
      className="fixed inset-0 bg-black/70 flex items-center justify-center p-6 z-50"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-w-3xl w-full max-h-full overflow-auto bg-neutral-900 border border-neutral-800 rounded-lg shadow-2xl"
      >
        <div className="flex items-start gap-3 px-6 py-4 border-b border-neutral-800 sticky top-0 bg-neutral-900">
          <span
            className={`text-xs px-2 py-0.5 rounded border font-mono uppercase tracking-wider ${
              issue.severity === 'critical'
                ? 'bg-red-500/20 text-red-300 border-red-500/40'
                : issue.severity === 'major'
                  ? 'bg-yellow-500/20 text-yellow-300 border-yellow-500/40'
                  : 'bg-neutral-500/20 text-neutral-300 border-neutral-500/40'
            }`}
          >
            {issue.severity}
          </span>
          <div className="flex-1 min-w-0">
            <h2 className="text-lg text-neutral-100 font-semibold">{issue.title}</h2>
            <div className="text-xs text-neutral-500 font-mono">
              {issue.id} · {hh(issue.loggedAt)}
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-100 text-2xl leading-none"
            aria-label="close"
          >
            ×
          </button>
        </div>

        <div className="px-6 py-4 space-y-4 text-sm">
          <div>
            <div className="text-xs uppercase tracking-wider text-neutral-500 mb-1">Description</div>
            <p className="text-neutral-200 whitespace-pre-wrap">{issue.description}</p>
          </div>

          <div>
            <div className="text-xs uppercase tracking-wider text-neutral-500 mb-1">Location</div>
            <div className="text-neutral-200 font-mono text-xs break-all">
              {issue.location || <span className="italic text-neutral-500">(not set)</span>}
            </div>
          </div>

          {issue.reproductionSteps.length > 0 && (
            <div>
              <div className="text-xs uppercase tracking-wider text-neutral-500 mb-1">Steps to reproduce</div>
              <ol className="list-decimal list-inside text-neutral-200 space-y-1">
                {issue.reproductionSteps.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ol>
            </div>
          )}

          {screenshotUrl && (
            <div>
              <div className="text-xs uppercase tracking-wider text-neutral-500 mb-1">Screenshot</div>
              <img
                src={screenshotUrl}
                alt="issue screenshot"
                className="max-w-full rounded border border-neutral-800"
              />
            </div>
          )}

          {issue.consoleLogsAtTime && issue.consoleLogsAtTime.length > 0 && (
            <div>
              <div className="text-xs uppercase tracking-wider text-neutral-500 mb-1">
                Console (at issue time)
              </div>
              <pre className="text-xs bg-neutral-950 border border-neutral-800 rounded p-3 overflow-auto whitespace-pre-wrap">
                {issue.consoleLogsAtTime
                  .map((log) => `[${log.level}] ${log.text}`)
                  .join('\n')}
              </pre>
            </div>
          )}

          {issue.networkErrorsAtTime && issue.networkErrorsAtTime.length > 0 && (
            <div>
              <div className="text-xs uppercase tracking-wider text-neutral-500 mb-1">
                Network errors (at issue time)
              </div>
              <pre className="text-xs bg-neutral-950 border border-neutral-800 rounded p-3 overflow-auto whitespace-pre-wrap">
                {issue.networkErrorsAtTime
                  .map((err) => `${err.method} ${err.status} ${err.statusText} - ${err.url}`)
                  .join('\n')}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
