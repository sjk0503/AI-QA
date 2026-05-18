import { useEffect, useState } from 'react';
import { useStore } from '../lib/store';

export default function CurrentAction() {
  const current = useStore((s) => s.currentAction);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!current) return;
    const tick = () => setElapsed(Date.now() - current.startedAt);
    tick();
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [current]);

  return (
    <div className="border-t border-neutral-800 bg-neutral-950 px-4 py-3 text-sm min-h-[96px]">
      {current ? (
        <>
          <div className="flex items-baseline gap-3">
            <span className="inline-block w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
            <span className="font-mono text-blue-300">{current.tool}</span>
            <span className="text-neutral-500 text-xs">running {(elapsed / 1000).toFixed(1)}s</span>
          </div>
          <pre className="mt-2 text-xs text-neutral-400 font-mono overflow-x-auto whitespace-pre-wrap break-all">
            {JSON.stringify(current.input, null, 2)}
          </pre>
        </>
      ) : (
        <div className="text-neutral-500 text-sm italic">idle · waiting for next tool call</div>
      )}
    </div>
  );
}
