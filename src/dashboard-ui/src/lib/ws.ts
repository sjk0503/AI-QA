import type { ServerEvent } from './types';

type Handler = (event: ServerEvent) => void;
type ConnHandler = (connected: boolean) => void;

export function connectWebSocket(
  url: string,
  onEvent: Handler,
  onConnChange: ConnHandler,
): () => void {
  let ws: WebSocket | null = null;
  let stopped = false;
  let retryDelay = 500;

  const connect = (): void => {
    if (stopped) return;
    ws = new WebSocket(url);

    ws.addEventListener('open', () => {
      retryDelay = 500;
      onConnChange(true);
    });

    ws.addEventListener('message', (ev) => {
      try {
        const data = JSON.parse(ev.data as string) as ServerEvent;
        onEvent(data);
      } catch {
        void 0;
      }
    });

    ws.addEventListener('close', () => {
      onConnChange(false);
      if (stopped) return;
      const delay = Math.min(retryDelay, 10_000);
      retryDelay = Math.min(retryDelay * 2, 10_000);
      setTimeout(connect, delay);
    });

    ws.addEventListener('error', () => {
      try {
        ws?.close();
      } catch {
        void 0;
      }
    });
  };

  connect();

  return () => {
    stopped = true;
    try {
      ws?.close();
    } catch {
      void 0;
    }
  };
}
