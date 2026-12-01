// web icons are Lucide, 1.75 stroke at 20 px. Decorative by default (aria-hidden);
// give a meaningful icon an `aria-label` and `aria-hidden={false}`.
import {
  ArrowLeft,
  Battery,
  BatteryLow,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Inbox,
  LogOut,
  MapPinOff,
  Navigation,
  Phone,
  RotateCw,
  Search,
  Send,
  ShieldCheck,
  Volume2,
  VolumeX,
  type LucideProps,
} from "lucide-react";
import { make } from "./IconCore";

export { AlertCircleIcon, CheckCircleIcon, WarningIcon, XIcon, type IconProps } from "./IconCore";

export const ArrowLeftIcon = /* @__PURE__ */ make(ArrowLeft, "ArrowLeftIcon");
export const BatteryIcon = /* @__PURE__ */ make(Battery, "BatteryIcon");
export const BatteryLowIcon = /* @__PURE__ */ make(BatteryLow, "BatteryLowIcon");
export const CheckIcon = /* @__PURE__ */ make(Check, "CheckIcon");
export const ChevronDownIcon = /* @__PURE__ */ make(ChevronDown, "ChevronDownIcon");
export const CopyIcon = /* @__PURE__ */ make(Copy, "CopyIcon");
export const ExternalLinkIcon = /* @__PURE__ */ make(ExternalLink, "ExternalLinkIcon");
export const InboxIcon = /* @__PURE__ */ make(Inbox, "InboxIcon");
export const LogOutIcon = /* @__PURE__ */ make(LogOut, "LogOutIcon");
export const MapPinOffIcon = /* @__PURE__ */ make(MapPinOff, "MapPinOffIcon");
export const NavigationIcon = /* @__PURE__ */ make(Navigation, "NavigationIcon");
export const PhoneIcon = /* @__PURE__ */ make(Phone, "PhoneIcon");
export const RetryIcon = /* @__PURE__ */ make(RotateCw, "RetryIcon");
export const SearchIcon = /* @__PURE__ */ make(Search, "SearchIcon");
export const SendIcon = /* @__PURE__ */ make(Send, "SendIcon");
export const ShieldCheckIcon = /* @__PURE__ */ make(ShieldCheck, "ShieldCheckIcon");
export const VolumeOnIcon = /* @__PURE__ */ make(Volume2, "VolumeOnIcon");
export const VolumeOffIcon = /* @__PURE__ */ make(VolumeX, "VolumeOffIcon");

/** Battery glyph that switches to the low variant (and warning tone is the caller's job) at ≤ 20 %. */
export function BatteryLevelIcon({ level, ...props }: LucideProps & { level: number | null | undefined }) {
  return level != null && level <= 20 ? <BatteryLowIcon {...props} /> : <BatteryIcon {...props} />;
}
