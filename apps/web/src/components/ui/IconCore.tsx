// The icons used on the /login path (Banner, Toast), plus the shared `make` wrapper. Split from Icons.tsx
// so the login chunk doesn't carry every Lucide glyph. Import from "./Icons" everywhere else.
import { CircleAlert, CircleCheck, TriangleAlert, X, type LucideIcon, type LucideProps } from "lucide-react";

export type IconProps = LucideProps;

export function make(Icon: LucideIcon, name: string) {
  const Wrapped = ({ size = 20, strokeWidth = 1.75, ...props }: LucideProps) => (
    <Icon size={size} strokeWidth={strokeWidth} aria-hidden {...props} />
  );
  Wrapped.displayName = name;
  return Wrapped;
}

export const AlertCircleIcon = /* @__PURE__ */ make(CircleAlert, "AlertCircleIcon");
export const CheckCircleIcon = /* @__PURE__ */ make(CircleCheck, "CheckCircleIcon");
export const WarningIcon = /* @__PURE__ */ make(TriangleAlert, "WarningIcon");
export const XIcon = /* @__PURE__ */ make(X, "XIcon");
