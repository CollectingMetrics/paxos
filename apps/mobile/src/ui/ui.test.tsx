import { describe, expect, it, jest } from "@jest/globals";
import { act, create } from "react-test-renderer";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { dayPart, formatClock, formatElapsed, maskPhone, initials, firstName, strings, t, tn } from "../i18n";
import {
  Banner,
  ConfirmDialog,
  CountdownOverlay,
  DeliveryList,
  GuardianRow,
  GuardiansSummary,
  HealthRow,
  PermissionCard,
  PermissionStepScreen,
  PhoneField,
  PrimaryButton,
  SafetyStatusBar,
  ShareCard,
  SosHoldButton,
  StatusTimeline,
  ToastProvider,
  Button,
  Card,
  CountdownRing,
  Screen,
  SegmentedChips,
  SosActionBar,
  SosStatusHeader,
  StatusLabel,
  TextButton,
  Beacon,
  reachedSteps,
} from "./index";
import { palettes, radius, statusTone, ThemeScope, themes, tonesFor, typography } from "../theme";

// Icons are a font; render a plain View in tests (also sidesteps expo-font → expo-asset resolution).
jest.mock("@expo/vector-icons/MaterialCommunityIcons", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return { __esModule: true, default: View };
});

jest.mock("expo-haptics", () => ({
  impactAsync: jest.fn(() => Promise.resolve()),
  notificationAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
  NotificationFeedbackType: { Warning: "warning", Success: "success", Error: "error" },
}));

const metrics = { frame: { x: 0, y: 0, width: 393, height: 873 }, insets: { top: 24, left: 0, right: 0, bottom: 16 } };
const noop = () => undefined;

describe("i18n", () => {
  it("interpolates and pluralises", () => {
    expect(t("home.greeting", { firstName: "Priya" })).toBe("Hi, Priya");
    expect(tn("status.READY", 1)).toBe("Ready · 1 guardian linked");
    expect(tn("status.READY", 3)).toBe("Ready · 3 guardians linked");
    expect(t("sos.status.EN_ROUTE.title")).toBe("Help is on the way");
  });
  it("formats", () => {
    expect(maskPhone("9876504321")).toBe("+91\u00A098••••\u00A04321");
    expect(maskPhone("+919876504321")).toBe("+91\u00A098••••\u00A04321");
    expect(initials("Priya Sharma")).toBe("PS");
    expect(firstName("Priya Sharma")).toBe("Priya");
    expect(formatElapsed(65 * 60_000)).toBe("1 h 5 min");
    expect(formatClock(72_000)).toBe("1:12");
    expect(formatClock(3_723_000)).toBe("1:02:03");
    expect(dayPart(new Date(2026, 0, 1, 2, 56))).toBe("night");
    expect(dayPart(new Date(2026, 0, 1, 9))).toBe("morning");
    expect(dayPart(new Date(2026, 0, 1, 19))).toBe("evening");
  });
  it("has no emoji in UI copy", () => {
    const all = JSON.stringify(strings);
    expect(/\p{Extended_Pictographic}/u.test(all)).toBe(false);
  });
});

describe("ui kit renders", () => {
  it("renders every main component without crashing", () => {
    let tree: ReturnType<typeof create> | undefined;
    act(() => {
      tree = create(
        <SafeAreaProvider initialMetrics={metrics}>
          <ToastProvider>
            <SafetyStatusBar status={{ key: "READY", text: tn("status.READY", 2) }} onPress={noop} />
            <SosHoldButton onTrigger={noop} />
            <CountdownOverlay endsAt={Date.now() + 5000} onCancel={noop} />
            <StatusTimeline status="ACKNOWLEDGED" events={[{ type: "ACTIVATED", at: Date.now() - 60_000 }]} />
            <DeliveryList items={[{ id: "1", guardianName: "Amma", state: "delivered" }]} onSms={noop} />
            <ShareCard onStart={noop} onManage={noop} onStop={noop} />
            <GuardiansSummary linked={1} total={2} names={["Amma", "Ravi"]} onPress={noop} onAdd={noop} />
            <GuardianRow guardian={{ name: "Amma", phone: "9876504321", linked: true }} onPress={noop} />
            <HealthRow icon="server-network" label="Server" state="loading" />
            <PermissionCard kind="battery" onFix={noop} />
            <Banner tone="warning" message={t("share.backgroundWarning")} />
            <PhoneField label="Mobile" value="" onChangeText={noop} />
            <PrimaryButton label="Go" onPress={noop} loading />
            <ConfirmDialog visible title="T" cancelLabel="Cancel" confirmLabel="OK" onCancel={noop} />
            <PermissionStepScreen step={1} icon="map-marker" title="T" body="**B**" primary={{ label: "P", onPress: noop }} />
          </ToastProvider>
        </SafeAreaProvider>,
      );
    });
    expect(tree!.toJSON()).toBeTruthy();
    act(() => tree!.unmount());
  });

  it("SOS: short press never triggers, full 1.5 s hold triggers once, a11y activate triggers", () => {
    jest.useFakeTimers();
    const onTrigger = jest.fn();
    let tree: ReturnType<typeof create> | undefined;
    act(() => {
      tree = create(<SosHoldButton onTrigger={onTrigger} />);
    });
    const btn = tree!.root.find((n) => n.props.accessibilityLabel === t("a11y.sosButton") && !!n.props.onResponderGrant);
    const touchHistory = { numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: 0, touchBank: [{ touchActive: true, startPageX: 0, startPageY: 0, startTimeStamp: 0, currentPageX: 0, currentPageY: 0, currentTimeStamp: 0, previousPageX: 0, previousPageY: 0, previousTimeStamp: 0 }] };
    const evt = { nativeEvent: { touches: [{}], changedTouches: [{}], locationX: 110, locationY: 110, pageX: 0, pageY: 0, timestamp: 0 }, touchHistory };

    // Short press: release after 800 ms.
    act(() => {
      btn.props.onStartShouldSetResponder(evt);
      btn.props.onResponderGrant(evt);
    });
    act(() => jest.advanceTimersByTime(800));
    act(() => btn.props.onResponderRelease(evt));
    act(() => jest.advanceTimersByTime(2000));
    expect(onTrigger).not.toHaveBeenCalled();

    // Full hold.
    act(() => {
      btn.props.onStartShouldSetResponder(evt);
      btn.props.onResponderGrant(evt);
    });
    act(() => jest.advanceTimersByTime(1500));
    expect(onTrigger).toHaveBeenCalledTimes(1);
    act(() => jest.advanceTimersByTime(1000));

    // TalkBack action.
    act(() => btn.props.onAccessibilityAction({ nativeEvent: { actionName: "activate" } }));
    expect(onTrigger).toHaveBeenCalledTimes(2);
    act(() => tree!.unmount());
    jest.useRealTimers();
  });

  it("renders every main component in light, dark and the SOS place", () => {
    for (const scheme of ["light", "dark", "sos"] as const) {
      let tree: ReturnType<typeof create> | undefined;
      act(() => {
        tree = create(
          <SafeAreaProvider initialMetrics={metrics}>
            <ThemeScope scheme={scheme}>
              <Screen sos={scheme === "sos"}>
                <Card tone="warning" title="T">
                  <StatusLabel status="ACTIVE" filled label="SOS sent" />
                </Card>
                <SegmentedChips options={[{ value: 1, label: "1" }, { value: 2, label: "2" }]} value={1} onChange={noop} accessibilityLabel="d" />
                <SosStatusHeader status="EN_ROUTE" since="Since 22:04 · 3 min" />
                <SosActionBar onCall112={noop} onImSafe={noop} />
                <CountdownRing endsAt={Date.now() + 3000} haptic={false} />
                {(["primary", "tonal", "outline", "sos", "text", "dangerText", "secondary", "danger", "neutralOutline", "dangerOutline"] as const).map((v) => (
                  <Button key={v} variant={v} label={v} onPress={noop} />
                ))}
              </Screen>
            </ThemeScope>
          </SafeAreaProvider>,
        );
      });
      expect(tree!.toJSON()).toBeTruthy();
      act(() => tree!.unmount());
    }
  });
});

describe("Beacon tokens", () => {
  it("carries the DESIGN_SYSTEM values for both themes", () => {
    expect(palettes.dark.bg).toBe("#121A26");
    expect(palettes.light.bg).toBe("#F2F4F7");
    expect(palettes.dark.action.primary).toBe("#8FA8FF");
    expect(palettes.light.action.primary).toBe("#3651D4");
    expect(palettes.dark.sos.fill).toBe("#E0263F");
    expect(palettes.light.sos.fill).toBe("#C81830");
    expect(palettes.dark.success.base).toBe("#3DD6B8");
    expect(palettes.light.warning.base).toBe("#985800");
    // SOS place is always dark, identical in both themes; its primary control is white.
    expect(palettes.light.sos.surface).toBe(palettes.dark.sos.surface);
    expect(themes.sos.c.bg).toBe("#3B0B16");
    expect(themes.sos.c.action.primary).toBe("#FFFFFF");
    expect(themes.sos.dark).toBe(true);
  });
  it("maps display tokens to Bricolage and UI tokens to Instrument Sans, tabular countdown, capped scale", () => {
    for (const k of ["display", "countdown", "title1", "sosLabel"] as const) expect(typography[k].fontFamily).toBe("BricolageGrotesque_700Bold");
    for (const k of ["title2", "timer"] as const) expect(typography[k].fontFamily).toBe("BricolageGrotesque_600SemiBold");
    for (const k of ["body", "subhead"] as const) expect(typography[k].fontFamily).toBe("InstrumentSans_400Regular");
    for (const tk of Object.values(typography)) {
      expect(["400", "500", "600", "700"]).toContain(tk.fontWeight);
      expect(tk.maxFontSizeMultiplier).toBeLessThanOrEqual(2);
    }
    expect(typography.countdown.fontSize).toBe(120);
    expect(typography.countdown.fontVariant).toContain("tabular-nums");
    expect(typography.countdown.maxFontSizeMultiplier).toBe(1.2);
  });
  it("uses radii by hierarchy: controls 14, panels 20, sheets 28", () => {
    expect(radius.control).toBe(14);
    expect(radius.md).toBe(20);
    expect(radius.lg).toBe(28);
  });
  it("maps statuses to one shared tone set and brightens SOS dots on the SOS surface", () => {
    expect(statusTone.ACTIVE).toBe("sos");
    expect(statusTone.EN_ROUTE).toBe("accent");
    expect(statusTone.RESOLVED).toBe("success");
    expect(tonesFor(palettes.dark).danger).toEqual(tonesFor(palettes.dark).sos);
    expect(tonesFor(themes.sos.c).sos.solid).toBe(palettes.dark.sos.text);
  });
  it("text buttons no longer force left alignment", () => {
    let tree: ReturnType<typeof create> | undefined;
    act(() => {
      tree = create(<TextButton label="Call 112" onPress={noop} />);
    });
    const styles = JSON.stringify(tree!.toJSON());
    expect(styles).not.toContain("flex-start");
    act(() => tree!.unmount());
  });
});

describe("truthful SOS timeline", () => {
  const now = Date.now();
  it("a user-resolved incident never ticks acknowledged or en route", () => {
    const r = reachedSteps("RESOLVED", [
      { type: "ACTIVATED", at: now - 60_000 },
      { type: "RESOLVED", at: now },
    ]);
    expect(r.sent).toBe(now - 60_000);
    expect(r.acknowledged).toBe(false);
    expect(r.enRoute).toBe(false);
    expect(r.resolved).toBe(now);
  });
  it("PENDING has nothing done; ACKNOWLEDGED implies sent + acknowledged only", () => {
    expect(reachedSteps("PENDING", []).sent).toBe(false);
    const r = reachedSteps("ACKNOWLEDGED", []);
    expect(r.sent).toBe(null);
    expect(r.acknowledged).toBe(null);
    expect(r.enRoute).toBe(false);
  });
  it("renders the Beacon (static and pulsing) and the timeline on every theme", () => {
    for (const scheme of ["light", "dark", "sos"] as const) {
      let tree: ReturnType<typeof create> | undefined;
      act(() => {
        tree = create(
          <ThemeScope scheme={scheme}>
            <Beacon core={64} tone="success" />
            <Beacon core={64} tone="sos" pulse cycles={2} />
            <StatusTimeline status="RESOLVED" events={[{ type: "ACTIVATED", at: now }]} compact endLabel="You marked yourself safe" />
          </ThemeScope>,
        );
      });
      const json = JSON.stringify(tree!.toJSON());
      expect(json).toContain("You marked yourself safe");
      expect(json).not.toContain(t("sos.timeline.acknowledged"));
      act(() => tree!.unmount());
    }
  });
});
