// Public API of src/notifications.
export { CHANNELS, channelOf, ensureChannels, installNotificationHandler, type ChannelId } from "./channels";
export { LOCAL_COPY, notifyLocal, type LocalKind } from "./local";
export {
  ACTION_CANCEL,
  ACTION_OPEN,
  ACTION_SOS,
  CATEGORY_COUNTDOWN,
  CATEGORY_PROTECT,
  CATEGORY_SOS_ACTIVE,
  PROTECT_NOTIFICATION_ID,
  dismissAllSafeTrackNotifications,
  dismissProtectNotification,
  registerProtectCategory,
  registerProtectTask,
  showProtectNotification,
  showSharingNotification,
  showSosActiveNotification,
  showSosCancellingNotification,
  showSosCountdownNotification,
  type ProtectNotificationOptions,
} from "./protect";
export { ongoingVariant, syncOngoingNotification, type OngoingVariant } from "./ongoing";
export { canCancelFromNotification, handleNotificationTask, installNotificationResponseListener } from "./responses";
