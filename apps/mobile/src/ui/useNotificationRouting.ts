// Warm notification taps (B3a: SOS notifications carry data.url = "/sos"). Action buttons are handled by
// src/notifications/responses; this only routes the plain "tap the notification" case. Runs only once the root
// navigator is mounted, and only to known in-app routes.
import * as Notifications from "expo-notifications";
import { usePathname, useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";

const ALLOWED = new Set(["/sos", "/sos/offline", "/home", "/share", "/settings/health"]);

export function useNotificationRouting(enabled: boolean): void {
  const router = useRouter();
  const pathname = usePathname();
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    // On "/" the boot router is still deciding (cold start from a tap): its SOS gate already routes to /sos.
    if (!enabled || !response || pathname === "/") return;
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const id = response.notification.request.identifier + String(response.notification.date);
    if (handled.current === id) return;
    handled.current = id;
    const url = (response.notification.request.content.data as { url?: unknown } | undefined)?.url;
    if (typeof url !== "string" || !ALLOWED.has(url) || pathname === url) return;
    router.push(url as Href);
  }, [enabled, response, pathname, router]);
}
