import { fetch } from "expo/fetch";
import { createApiSession, type ApiSessionOptions } from "../api/api-session.ts";
import { createFetchEventStreamAdapter } from "../api/fetch-event-stream-adapter.ts";

/**
 * Creates the mobile API session with Expo SDK's native streaming Fetch.
 * SDK 58 provides streaming response bodies on Android and iOS; no custom
 * Kotlin bridge or additional network dependency is required.
 */
export function createExpoApiSession(
  options: Omit<ApiSessionOptions, "openEventStream">,
) {
  return createApiSession({
    ...options,
    ...(process.env.EXPO_PUBLIC_RUNNER_ENABLE_EVENT_STREAMS === "true"
      ? { openEventStream: createFetchEventStreamAdapter(fetch) }
      : {}),
  });
}
