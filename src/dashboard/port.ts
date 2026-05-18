import { createServer } from 'node:net';

const checkPort = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', () => {
      srv.close();
      resolve(false);
    });
    srv.once('listening', () => {
      srv.close(() => resolve(true));
    });
    srv.listen(port, '127.0.0.1');
  });

export async function findAvailablePort(start: number, tries = 20): Promise<number> {
  for (let i = 0; i < tries; i += 1) {
    const port = start + i;
    const free = await checkPort(port);
    if (free) return port;
  }
  throw new Error(`no free port in range ${start}..${start + tries - 1}`);
}
