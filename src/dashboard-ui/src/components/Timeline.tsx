import { useEffect, useRef } from 'react';
import { useStore } from '../lib/store';
import type { TimelineItem } from '../lib/types';

const hh = (ts: number): string => new Date(ts).toLocaleTimeString('en-GB', { hour12: false });

const severityColor: Record<string, string> = {
  critical: 'text-red-400',
  major: 'text-yellow-400',
  minor: 'text-neutral-400',
};

const renderItem = (item: TimelineItem): { icon: string; color: string; text: string } => {
  switch (item.kind) {
    case 'action': {
      const icon = item.status === 'running' ? '▶' : item.success === false ? '✖' : '✓';
      const color = item.status === 'running' ? 'text-blue-300' : item.success === false ? 'text-red-400' : 'text-neutral-300';
      const dur = item.durationMs !== undefined ? ` (${item.durationMs}ms)` : '';
      return { icon, color, text: `${item.tool}${dur}` };
    }
    case 'issue':
      return {
        icon: '●',
        color: severityColor[item.severity] ?? 'text-neutral-400',
        text: `[${item.severity}] ${item.title}`,
      };
    case 'observation':
      return {
        icon: '◦',
        color: 'text-cyan-400',
        text: item.tag ? `[${item.tag}] ${item.note}` : item.note,
      };
    case 'navigation':
      return { icon: '→', color: 'text-purple-300', text: item.url };
    case 'screenshot':
      return { icon: '📷', color: 'text-neutral-400', text: item.reason };
    case 'session':
      return {
        icon: item.phase === 'started' ? '◉' : '◎',
        color: 'text-green-400',
        text: `session ${item.phase}`,
      };
  }
};

export default function Timeline() {
  const timeline = useStore((s) => s.timeline);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [timeline]);

  return (
    <div className="h-full flex flex-col">
      <div className="px-4 py-2 border-b border-neutral-800 text-xs uppercase tracking-wider text-neutral-500">
        Timeline
      </div>
      <div ref={scrollRef} className="flex-1 overflow-auto px-4 py-2 text-xs font-mono">
        {timeline.length === 0 ? (
          <div className="text-neutral-600 italic">no events yet</div>
        ) : (
          timeline.map((item, idx) => {
            const ts = 'timestamp' in item ? item.timestamp : item.startedAt;
            const { icon, color, text } = renderItem(item);
            return (
              <div key={idx} className="py-0.5 flex gap-2">
                <span className="text-neutral-600 shrink-0">{hh(ts)}</span>
                <span className={`${color} shrink-0 w-4 text-center`}>{icon}</span>
                <span className={`${color} truncate`} title={text}>
                  {text}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
