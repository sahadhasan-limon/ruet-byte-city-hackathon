import pino, { type Logger, type LoggerOptions } from 'pino';

export function buildLoggerOptions(level: string): LoggerOptions {
  return {
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'DATABASE_URL',
        '*.DATABASE_URL',
        '*.password',
        '*.connectionString',
      ],
      censor: '[REDACTED]',
    },
  };
}

export function createLogger(level = 'info'): Logger {
  return pino(buildLoggerOptions(level));
}
