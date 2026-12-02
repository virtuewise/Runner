export interface RunnerNetworkState {
  readonly isConnected?: boolean | null;
  readonly isInternetReachable?: boolean | null;
}

/** Treat an unknown reachability probe as provisional, but never an explicit offline state. */
export function isRunnerNetworkAvailable(state: RunnerNetworkState): boolean {
  return state.isConnected === true && state.isInternetReachable !== false;
}

/** Trigger recovery on the first online observation and on each offline-to-online transition. */
export function isRunnerNetworkRecovery(previous: boolean | null, current: boolean): boolean {
  return current && previous !== true;
}
