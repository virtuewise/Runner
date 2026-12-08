import type { Server } from "node:http";
import type { OutboxWorkerHandle } from "./outbox-worker-runtime.ts";

export interface RunnerProcessOptions {
  readonly server: Server;
  readonly host: string;
  readonly port: number;
  readonly startOutboxWorker: () => OutboxWorkerHandle;
  readonly closeDatabase: () => Promise<void>;
  readonly onError: (error: unknown) => void;
  readonly installSignalHandlers?: boolean;
}

export interface RunnerProcessHandle {
  /** Stops accepting HTTP traffic, drains requests and the active outbox batch, then closes PostgreSQL. */
  stop(): Promise<void>;
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    // Close idle keep-alive sockets after stopping acceptance; active requests still drain.
    server.closeIdleConnections();
  });
}

function reportError(callback: (error: unknown) => void, error: unknown): void {
  try {
    callback(error);
  } catch {
    // A failing logger must not interrupt process shutdown.
  }
}

/**
 * Starts the HTTP listener before the outbox worker and owns their graceful shutdown.
 * No signals, sockets, workers or database connections are created at module import time.
 */
export async function startRunnerProcess(options: RunnerProcessOptions): Promise<RunnerProcessHandle> {
  if (options.server.listening) throw new Error("HTTP server is already listening");

  const configurationError = !options.host.trim()
    ? new Error("host must not be empty")
    : !Number.isSafeInteger(options.port) || options.port < 0 || options.port > 65_535
      ? new Error("port must be an integer between 0 and 65535")
      : null;
  if (configurationError) {
    try {
      await options.closeDatabase();
    } catch (cleanupError) {
      throw new AggregateError(
        [configurationError, cleanupError],
        "RUNNER process configuration and database cleanup failed",
      );
    }
    throw configurationError;
  }

  try {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        options.server.off("error", onError);
        options.server.off("listening", onListening);
      };
      const onError = (error: Error) => { cleanup(); reject(error); };
      const onListening = () => { cleanup(); resolve(); };
      options.server.once("error", onError);
      options.server.once("listening", onListening);
      try {
        options.server.listen(options.port, options.host);
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  } catch (startupError) {
    try {
      await options.closeDatabase();
    } catch (cleanupError) {
      throw new AggregateError(
        [startupError, cleanupError],
        "RUNNER HTTP startup and database cleanup failed",
      );
    }
    throw startupError;
  }

  let worker: OutboxWorkerHandle;
  try {
    worker = options.startOutboxWorker();
  } catch (startupError) {
    const cleanupErrors: unknown[] = [];
    try { await closeServer(options.server); } catch (error) { cleanupErrors.push(error); }
    try { await options.closeDatabase(); } catch (error) { cleanupErrors.push(error); }
    if (cleanupErrors.length > 0) {
      throw new AggregateError([startupError, ...cleanupErrors], "RUNNER process startup and cleanup failed");
    }
    throw startupError;
  }

  let stopPromise: Promise<void> | undefined;
  const removeSignalHandlers = () => {
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
  };
  const stop = (): Promise<void> => {
    if (stopPromise) return stopPromise;
    stopPromise = (async () => {
      const failures: unknown[] = [];
      const shutdown = await Promise.allSettled([
        closeServer(options.server),
        Promise.resolve().then(() => worker.stop()),
      ]);
      for (const result of shutdown) {
        if (result.status === "rejected") failures.push(result.reason);
      }
      try {
        await options.closeDatabase();
      } catch (error) {
        failures.push(error);
      }
      removeSignalHandlers();
      if (failures.length > 0) {
        throw new AggregateError(failures, "RUNNER process shutdown did not complete cleanly");
      }
    })();
    return stopPromise;
  };
  const onSignal = () => {
    void stop().catch(error => {
      reportError(options.onError, error);
      process.exitCode = 1;
    });
  };

  if (options.installSignalHandlers !== false) {
    process.once("SIGTERM", onSignal);
    process.once("SIGINT", onSignal);
  }

  return { stop };
}
