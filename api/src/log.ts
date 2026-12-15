export interface Log {
  log(message: string, ...data: unknown[]): void;
  warn(message: string, ...data: unknown[]): void;
  error(message: string, ...data: unknown[]): void;
}

/** One JSON line per entry, which Log Analytics splits into fields. */
function line(level: string, message: string, data: unknown[]) {
  const fields = data.map((d) => (d instanceof Error ? { error: d.message, stack: d.stack } : d));
  return JSON.stringify({
    level,
    message,
    ...(fields.length ? { data: fields.length === 1 ? fields[0] : fields } : {}),
  });
}
export const jsonLog: Log = {
  log: (message, ...data) => console.log(line('info', message, data)),
  warn: (message, ...data) => console.warn(line('warn', message, data)),
  error: (message, ...data) => console.error(line('error', message, data)),
};
