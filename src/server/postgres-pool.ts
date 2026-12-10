import { Pool, type PoolConfig } from "pg";

export interface RunnerPostgresPoolOptions {
  readonly connectionString: string;
  /** Defaults to false for loopback and true for every remote host. */
  readonly ssl?: boolean;
  /**
   * Explicitly permits a plaintext client connection only when a trusted managed
   * proxy (for example Cloudflare Hyperdrive) terminates TLS and re-establishes it
   * to PostgreSQL. Never set this for a direct remote database connection.
   */
  readonly tlsTerminatedByTrustedProxy?: boolean;
  /** Disable TCP keepalive where the managed proxy owns connection lifecycle. */
  readonly keepAlive?: boolean;
  /** Optional trusted CA certificate in PEM format. */
  readonly caCertificate?: string;
  readonly maxConnections?: number;
  readonly connectionTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
  readonly statementTimeoutMs?: number;
  readonly queryTimeoutMs?: number;
  readonly applicationName?: string;
  /** Required host logger. Pool errors must not be silently discarded. */
  readonly onError: (error: Error) => void;
}

function boundedInteger(
  value: number | undefined,
  fallback: number,
  name: string,
  minimum: number,
  maximum: number,
): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved < minimum || resolved > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return resolved;
}

function isLoopback(hostname: string): boolean {
  return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(hostname.toLowerCase());
}

function parseConnectionString(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname) {
    throw new Error("DATABASE_URL must use the PostgreSQL protocol and include a host");
  }
  for (const parameter of ["sslmode", "sslcert", "sslkey", "sslrootcert"]) {
    if (url.searchParams.has(parameter)) {
      throw new Error("Configure PostgreSQL TLS with ssl and caCertificate options, not URL parameters");
    }
  }
  return url;
}

/**
 * Creates a bounded node-postgres pool with secure remote defaults.
 * Credentials and connection strings are never logged by this module.
 */
export function createRunnerPostgresPool(options: RunnerPostgresPoolOptions): Pool {
  const url = parseConnectionString(options.connectionString);
  const loopback = isLoopback(url.hostname);
  const tlsTerminatedByTrustedProxy = options.tlsTerminatedByTrustedProxy ?? false;
  if (tlsTerminatedByTrustedProxy && options.ssl === true) {
    throw new Error("TLS must be terminated by the trusted proxy, not duplicated by the PostgreSQL client");
  }
  const ssl = options.ssl ?? (!loopback && !tlsTerminatedByTrustedProxy);
  if (!loopback && !ssl && !tlsTerminatedByTrustedProxy) {
    throw new Error("Remote PostgreSQL connections require TLS or an explicitly trusted TLS-terminating proxy");
  }
  if (options.caCertificate !== undefined && !ssl) {
    throw new Error("A PostgreSQL CA certificate requires TLS");
  }
  if (options.caCertificate !== undefined && options.caCertificate.trim().length === 0) {
    throw new Error("caCertificate must not be empty");
  }

  const max = boundedInteger(options.maxConnections, 10, "maxConnections", 1, 50);
  const connectionTimeoutMillis = boundedInteger(
    options.connectionTimeoutMs, 5_000, "connectionTimeoutMs", 100, 30_000,
  );
  const idleTimeoutMillis = boundedInteger(
    options.idleTimeoutMs, 30_000, "idleTimeoutMs", 1_000, 300_000,
  );
  const statementTimeout = boundedInteger(
    options.statementTimeoutMs, 15_000, "statementTimeoutMs", 100, 120_000,
  );
  const queryTimeout = boundedInteger(
    options.queryTimeoutMs, 20_000, "queryTimeoutMs", 100, 120_000,
  );
  if (queryTimeout < statementTimeout) {
    throw new Error("queryTimeoutMs must be greater than or equal to statementTimeoutMs");
  }

  const applicationName = options.applicationName ?? "runner-api";
  if (!/^[a-zA-Z0-9._-]{1,63}$/.test(applicationName)) {
    throw new Error("applicationName must contain 1-63 letters, digits, dots, underscores or hyphens");
  }

  const config: PoolConfig = {
    connectionString: options.connectionString,
    ssl: ssl
      ? {
          rejectUnauthorized: true,
          ...(options.caCertificate === undefined ? {} : { ca: options.caCertificate }),
        }
      : false,
    max,
    connectionTimeoutMillis,
    idleTimeoutMillis,
    statement_timeout: statementTimeout,
    query_timeout: queryTimeout,
    application_name: applicationName,
    allowExitOnIdle: false,
    keepAlive: options.keepAlive ?? true,
  };
  const pool = new Pool(config);
  pool.on("error", error => {
    try {
      options.onError(error);
    } catch {
      // A failing logger must not crash the pool's idle-client error handler.
    }
  });
  return pool;
}

/** Returns a non-sensitive readiness probe suitable for the public /ready route. */
export function createPostgresReadinessProbe(
  pool: Pick<Pool, "query">,
  onError?: (error: unknown) => void,
): () => Promise<boolean> {
  return async () => {
    try {
      const result = await pool.query<{ ready: number }>("SELECT 1 AS ready");
      return result.rows[0]?.ready === 1;
    } catch (error) {
      try {
        onError?.(error);
      } catch {
        // Readiness remains false even if the host logger fails.
      }
      return false;
    }
  };
}
