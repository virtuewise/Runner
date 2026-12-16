import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { pushRouteOfData, type RunnerPushRoute } from "./runner-push-route.ts";

export type { RunnerPushRoute } from "./runner-push-route.ts";
export { parsePushRoute } from "./runner-push-route.ts";

export function pushRouteOf(notification: Notifications.Notification | null | undefined): RunnerPushRoute | null {
  return pushRouteOfData(notification?.request?.content?.data);
}

/**
 * Navigates to a validated route when the user taps a notification, once per
 * notification identifier. Cold-start responses are handled through the last-response hook.
 */
export function useRunnerPushNavigation(): void {
  const router = useRouter();
  const handled = useRef(new Set<string>());
  const lastResponse = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (Platform.OS === "web") return;
    const open = (response: Notifications.NotificationResponse | null | undefined) => {
      if (!response) return;
      const identifier = response.notification.request.identifier;
      if (identifier && handled.current.has(identifier)) return;
      const route = pushRouteOf(response.notification);
      if (!route) return;
      if (identifier) handled.current.add(identifier);
      if (route.pathname === "/operations") router.push("/operations");
      else router.push({ pathname: route.pathname, params: { missionId: route.missionId } });
    };

    open(lastResponse);
    const subscription = Notifications.addNotificationResponseReceivedListener(open);
    return () => subscription.remove();
    // lastResponse identity changes on each new response; router is stable.
  }, [lastResponse, router]);
}
