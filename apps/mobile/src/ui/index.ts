// UI kit barrel (Beacon). Screens import everything visual from here (see./README.md for props).
// Theme: `useTheme` / `<ThemeScope>` / `<Screen sos>` live in src/theme; every component follows the system light/dark.
export { Text, RichText, renderBold, toneColor, type TextProps, type TextTone } from "./Text";
export { Beacon, type BeaconProps, type BeaconTone } from "./Beacon";
export { Icon, TELEGRAM_ICON, outlineName, type IconName, type IconProps } from "./Icon";
export { Screen, type ScreenProps } from "./Screen";
export { AppBar, type AppBarProps, type IconAction } from "./AppBar";
export {
  Button,
  PrimaryButton,
  TonalButton,
  OutlineButton,
  SosButton,
  SosOutlineButton,
  SecondaryButton,
  DangerButton,
  DangerOutlineButton,
  NeutralButton,
  TextButton,
  usePressGuard,
  usePressScale,
  type ButtonProps,
  type ButtonVariant,
  type ButtonSize,
} from "./Button";
export { IconButton, type IconButtonProps } from "./IconButton";
export { TextField, PasswordField, PhoneField, type TextFieldProps } from "./TextField";
export { SegmentedChips, type SegmentedChipsProps, type SegmentedOption } from "./SegmentedChips";
export { Card, ListGroup, ListRow, KeyValueRow, SectionHeader, ROW_DIVIDER_INSET, cardStyles, type CardProps, type ListRowProps } from "./Card";
export { StatusLabel, StatusChip, LinkStatusChip, Badge, StatusDot, Avatar, Divider, type StatusLabelProps, type StatusChipProps } from "./Chips";
export { SafetyStatusBar, SAFETY_STATUS_META, type SafetyStatus, type SafetyStatusKey, type SafetyStatusBarProps } from "./SafetyStatusBar";
export { SosHoldButton, type SosHoldButtonProps } from "./SosHoldButton";
export { CountdownRing, CountdownOverlay, useCountdown, type CountdownRingProps, type CountdownOverlayProps } from "./Countdown";
export { StatusTimeline, reachedSteps, type StatusTimelineProps, type TimelineEvent, type TimelineIncidentStatus } from "./StatusTimeline";
export { DeliveryList, DeliveryStatusRow, type DeliveryItem, type DeliveryState, type DeliveryListProps } from "./DeliveryList";
export { SosStatusHeader, SosLocationLine, SosActionBar, SosResolvedHero, type SosOpenStatus, type ResolvedOutcome } from "./SosPanels";
export {
  ShareCard,
  GuardiansSummary,
  GuardianRow,
  Call112Button,
  type ShareCardProps,
  type GuardiansSummaryProps,
  type GuardianRowProps,
} from "./HomeCards";
export {
  StepperHeader,
  PermissionStepScreen,
  PermissionCard,
  type StepperHeaderProps,
  type PermissionStepScreenProps,
  type PermissionKind,
  type StepAction,
} from "./Onboarding";
export { HealthRow, type HealthRowProps, type HealthState } from "./HealthRow";
export { EmptyState, ErrorState, LoadingState, StepList, IconCircle, type EmptyStateProps } from "./States";
export { Banner, ErrorBanner, OfflineBanner, type BannerProps, type BannerAction } from "./Banner";
export { Skeleton, type SkeletonProps } from "./Skeleton";
export {
  Sheet,
  ConfirmDialog,
  ToastProvider,
  useToast,
  type SheetProps,
  type ConfirmDialogProps,
  type ToastOptions,
  type ToastTone,
} from "./Overlays";
