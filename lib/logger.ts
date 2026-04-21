/**
 * Structured logger.
 *
 * For live debugging in production-like runs, set one of:
 * - AGENT_TOWN_VERBOSE_LOGS=1
 * - NEXT_PUBLIC_AGENT_TOWN_VERBOSE_LOGS=1
 *
 * This keeps warn/error always on, while allowing debug/info to be surfaced
 * when we need to trace runtime issues such as gateway dispatch failures.
 */

type LogFn = (...args: unknown[]) => void;

export interface Logger {
  debug: LogFn;
  info: LogFn;
  warn: LogFn;
  error: LogFn;
}

const isProd = typeof process !== "undefined" && process.env.NODE_ENV === "production";
const isVerbose =
  typeof process !== "undefined" &&
  (process.env.AGENT_TOWN_VERBOSE_LOGS === "1" ||
    process.env.NEXT_PUBLIC_AGENT_TOWN_VERBOSE_LOGS === "1");

function noop() {}

function normalizeArg(value: unknown): unknown {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
  }
  if (typeof value === "object" && value !== null) {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch {
      return String(value);
    }
  }
  return value;
}

function wrapConsole(method: "debug" | "info" | "warn" | "error", prefix: string): LogFn {
  const target = console[method].bind(console);
  return (...args: unknown[]) => {
    target(prefix, ...args.map(normalizeArg));
  };
}

export function createLogger(tag: string): Logger {
  const prefix = `[${tag}]`;
  if (isProd && !isVerbose) {
    return {
      debug: noop,
      info: noop,
      warn: wrapConsole("warn", prefix),
      error: wrapConsole("error", prefix),
    };
  }
  return {
    debug: wrapConsole("debug", prefix),
    info: wrapConsole("info", prefix),
    warn: wrapConsole("warn", prefix),
    error: wrapConsole("error", prefix),
  };
}
