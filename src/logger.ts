import pino from 'pino';

/**
 * Global logger.
 *
 * IMPORTANT: MCP stdio servers reserve stdout for the JSON-RPC protocol stream.
 * All log output MUST go to stderr (fd 2). Using pino.destination(2) guarantees
 * that property while keeping logs synchronous (safer during shutdown).
 */
export const logger = pino(
  {
    level: process.env.LOG_LEVEL ?? 'info',
    base: { name: 'ai-qa' },
    timestamp: pino.stdTimeFunctions.isoTime,
  },
  pino.destination({ dest: 2, sync: true }),
);
