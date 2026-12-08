import type { Pool } from "pg";
import {
  startRunnerPostgresProcess,
  type RunnerPostgresProcess,
  type RunnerPostgresProcessOptions,
} from "./runner-postgres-process.ts";
import { createSupabaseAuthentication } from "./supabase-authentication.ts";

/**
 * Starts the PostgreSQL-backed Runner API with Supabase JWT verification wired
 * into the HTTP authentication boundary. Hosts provide operational dependencies;
 * this adapter owns issuer/JWKS derivation so they cannot drift apart.
 */
export interface SupabaseRunnerPostgresProcessOptions
  extends Omit<RunnerPostgresProcessOptions, "accessTokenVerifier" | "bearerAuthentication"> {
  readonly supabaseUrl: string;
  readonly audience: string;
}

export async function startSupabaseRunnerPostgresProcess(
  options: SupabaseRunnerPostgresProcessOptions,
): Promise<RunnerPostgresProcess> {
  const { supabaseUrl, audience, ...processOptions } = options;
  let authentication: ReturnType<typeof createSupabaseAuthentication>;
  try {
    authentication = createSupabaseAuthentication({ supabaseUrl, audience });
  } catch (startupError) {
    try {
      await (processOptions.pool as Pool).end();
    } catch (cleanupError) {
      throw new AggregateError(
        [startupError, cleanupError],
        "RUNNER Supabase authentication configuration and PostgreSQL cleanup failed",
      );
    }
    throw startupError;
  }

  return await startRunnerPostgresProcess({
    ...processOptions,
    accessTokenVerifier: authentication.accessTokenVerifier,
    bearerAuthentication: authentication.bearerAuthentication,
  });
}
