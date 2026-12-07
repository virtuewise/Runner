export const RUNNER_PROVIDER_CAPABILITIES = [
  "identity",
  "pricing",
  "routing",
  "manifest-screening",
  "notifications",
] as const;

export type RunnerProviderCapability = (typeof RUNNER_PROVIDER_CAPABILITIES)[number];
export type ProviderHealthState = "ready" | "degraded" | "unavailable";

export interface RunnerProviderDefinition {
  readonly id: string;
  readonly capability: RunnerProviderCapability;
  readonly healthCheck: (signal: AbortSignal) => Promise<ProviderHealthState>;
}

export interface ProviderRegistryOptions {
  readonly providers: readonly RunnerProviderDefinition[];
  readonly requiredCapabilities: readonly RunnerProviderCapability[];
  readonly probeTimeoutMs?: number;
  readonly now?: () => string;
}

export interface ProviderHealth {
  readonly id: string;
  readonly capability: RunnerProviderCapability;
  readonly required: boolean;
  readonly state: ProviderHealthState;
}

export interface ProviderHealthReport {
  readonly status: ProviderHealthState;
  readonly checkedAt: string;
  readonly providers: readonly ProviderHealth[];
}

const DEFAULT_PROBE_TIMEOUT_MS = 2_000;
const MAX_PROBE_TIMEOUT_MS = 30_000;
const VALID_STATES = new Set<ProviderHealthState>([
  "ready",
  "degraded",
  "unavailable",
]);

function validateOptions(options: ProviderRegistryOptions): {
  readonly required: ReadonlySet<RunnerProviderCapability>;
  readonly probeTimeoutMs: number;
} {
  const probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  if (!Number.isSafeInteger(probeTimeoutMs) ||
      probeTimeoutMs < 100 ||
      probeTimeoutMs > MAX_PROBE_TIMEOUT_MS) {
    throw new Error(
      `probeTimeoutMs must be an integer between 100 and ${MAX_PROBE_TIMEOUT_MS}`,
    );
  }

  const required = new Set<RunnerProviderCapability>();
  for (const capability of options.requiredCapabilities) {
    if (!RUNNER_PROVIDER_CAPABILITIES.includes(capability)) {
      throw new Error(`Unsupported required provider capability: ${capability}`);
    }
    if (required.has(capability)) {
      throw new Error(`Duplicate required provider capability: ${capability}`);
    }
    required.add(capability);
  }

  const ids = new Set<string>();
  const configuredCapabilities = new Set<RunnerProviderCapability>();
  for (const provider of options.providers) {
    if (!/^[a-z][a-z0-9-]{1,62}$/.test(provider.id)) {
      throw new Error(`Invalid provider ID: ${provider.id}`);
    }
    if (ids.has(provider.id)) {
      throw new Error(`Duplicate provider ID: ${provider.id}`);
    }
    if (!RUNNER_PROVIDER_CAPABILITIES.includes(provider.capability)) {
      throw new Error(`Unsupported provider capability: ${provider.capability}`);
    }
    if (typeof provider.healthCheck !== "function") {
      throw new Error(`Provider ${provider.id} must define a health check`);
    }
    ids.add(provider.id);
    configuredCapabilities.add(provider.capability);
  }

  for (const capability of required) {
    if (!configuredCapabilities.has(capability)) {
      throw new Error(`Missing required provider capability: ${capability}`);
    }
  }

  return { required, probeTimeoutMs };
}

async function probeProvider(
  provider: RunnerProviderDefinition,
  timeoutMs: number,
): Promise<ProviderHealthState> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      provider.healthCheck(controller.signal),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(new Error("Provider health check timed out"));
        }, timeoutMs);
      }),
    ]);
    return VALID_STATES.has(result) ? result : "unavailable";
  } catch {
    return "unavailable";
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

/**
 * Creates a provider-neutral capability registry.
 *
 * Providers own their network clients and credentials. The registry exposes only
 * bounded health state; it never returns provider error text or configuration
 * values that could disclose secrets. Required capabilities must be configured
 * before the runtime can be composed.
 */
export function createProviderRegistry(options: ProviderRegistryOptions) {
  const { required, probeTimeoutMs } = validateOptions(options);
  const now = options.now ?? (() => new Date().toISOString());
  const providers = options.providers.map(provider => Object.freeze({
    id: provider.id,
    capability: provider.capability,
    required: required.has(provider.capability),
    healthCheck: provider.healthCheck,
  }));

  return Object.freeze({
    async checkHealth(): Promise<ProviderHealthReport> {
      const health = await Promise.all(providers.map(async provider => ({
        id: provider.id,
        capability: provider.capability,
        required: provider.required,
        state: await probeProvider(provider, probeTimeoutMs),
      })));

      const requiredFailure = health.some(
        provider => provider.required && provider.state !== "ready",
      );
      const anyDegraded = health.some(provider => provider.state !== "ready");
      const status: ProviderHealthState = requiredFailure
        ? "unavailable"
        : anyDegraded
          ? "degraded"
          : "ready";

      return Object.freeze({
        status,
        checkedAt: now(),
        providers: Object.freeze(health.map(provider => Object.freeze(provider))),
      });
    },
  });
}
