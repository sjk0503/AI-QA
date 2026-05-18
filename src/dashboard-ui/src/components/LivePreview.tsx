import { useStore } from '../lib/store';

export default function LivePreview() {
  const preview = useStore((s) => s.preview);
  const session = useStore((s) => s.session);
  const sessionEnded = useStore((s) => s.sessionEnded);

  const src = preview ? `data:${preview.mimeType};base64,${preview.base64}` : null;

  return (
    <div className="flex-1 min-h-0 flex items-center justify-center bg-neutral-900 p-4 overflow-auto">
      {src ? (
        <img
          src={src}
          alt="live preview"
          className="max-w-full max-h-full object-contain shadow-2xl rounded border border-neutral-800 transition-opacity duration-200"
        />
      ) : (
        <div className="text-center text-neutral-500 text-sm">
          {session
            ? sessionEnded
              ? 'session ended — preview stopped'
              : 'waiting for first preview frame…'
            : 'no active QA session'}
        </div>
      )}
    </div>
  );
}
