import { type Logger, pino } from 'pino';
import type { Env } from './config/env.ts';

export function createLogger(env: Pick<Env, 'LOG_LEVEL'>): Logger {
  return pino({ level: env.LOG_LEVEL, base: { service: 'runvey' } });
}
