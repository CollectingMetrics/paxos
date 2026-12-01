# SafeTrack UI kit (`src/ui`, `src/theme`, `src/i18n`)

Import visuals from `src/ui`, tokens from `src/theme`, and copy from `src/i18n`. **No raw colours, sizes or strings in screens.**
Components are presentational only: no fetch, no stores, no navigation. Screens pass data and callbacks.
Live demo of every component: route `/gallery` (`app/(dev)/gallery.tsx`).

## Beacon design system
- **Theme:** every component follows the system light/dark via `useTheme()` (`{ name, c, tone(), statusBar }`). Screens style with
  `const useStyles = makeStyles((t) => ({ box: { backgroundColor: t.c.surface } }))`. The static `colors`/`tones` exports are
  **deprecated** (dark palette, old key names) and only exist so older screens compile. `THEME_FOLLOWS_SYSTEM` pins dark if needed.
- **SOS place:** `<Screen sos>` (or `<ThemeScope scheme="sos">`) = full-bleed `sos.surface`, always dark; inside it `PrimaryButton`
  is the white button with deep-red text, `OutlineButton` the white outline, text is white. `CountdownOverlay`, `SosStatusHeader`, `SosActionBar` force it.
- **Buttons (radius 14):** `primary` (periwinkle fill) · `tonal` · `outline` · `sos` (red: SOS, Call 112, destructive confirm only) ·
  `sosOutline` · `sosSoft` (Home Call 112) · `text` · `dangerText`. Sizes `sm` 36 · `md` 52 · `lg` 56 · `xl` 64. Aliases: `secondary`→tonal, `danger`→sos, `neutralOutline`→outline.
- **Status:** `StatusLabel` (8 dp dot + label, `status=` uses the shared incident status → tone map; `filled` only for ACTIVE).
- **Type:** Bricolage Grotesque (display, titles, names, timers, SOS) + Instrument Sans (UI), loaded with `useFonts` in
  `app/_layout.tsx` (`src/theme/fonts.ts`; one family per weight on Android, system fallback if not loaded); `display title1 title2 headline body bodyStrong button subhead footnote footnoteStrong micro countdown sosLabel sosSub`;
  `<Text tabular>` for every time / count / distance. Old names (`h1 h2 title bodySm label caption`) alias the new ones.
- **Beacon:** `<Beacon>` (concentric rings + radial glow, tone prop) is the signature; it pulses only for the idle Home SOS
  (4 cycles) and unacknowledged SOS, static under reduced motion or in background.
- **Icons:** outline by default (auto `-outline` sibling); `<Icon filled>` only for active / critical.
- **Gallery:** `safetrack:///gallery` (system theme) · `?theme=light` · `?theme=dark`.

```ts
import { Screen, AppBar, PrimaryButton, SosHoldButton, useToast } from "../../src/ui";
import { makeStyles, space, haptics, useTheme, useReducedMotion } from "../../src/theme";
import { t, tn, formatTime, formatAgo, maskPhone } from "../../src/i18n";
```

## i18n
| Export | Use |
|---|---|
| `t(key, vars?)` | `t("home.greeting", { firstName })`. Keys are typed (`StringKey`). `{var}` is interpolated. Unknown keys return the key. |
| `tn(key, count, vars?)` | Plurals: picks `key_one` / `key_other`, `{n}` = count. `tn("status.READY", 2)`, `tn("home.guardiansCard.summary", total, { linked, total })` |
| `strings` | Raw object, e.g. arrays: `strings.onboarding.battery.steps` |
| `formatTime(d)` · `formatTimeSeconds(d)` · `formatAgo(d)` ("8 s ago") · `formatElapsed(ms)` · `maskPhone(p)` ("+91 98•••• 4321") · `firstName(n)` · `initials(n)` | Display helpers (device locale, 12/24 h follows the system) |

Strings may contain `**bold**` spans. Render them with `<RichText>` (or components that say "supports **bold**").
Error copy: `errors.network | server | rateLimited | invalidFields | sessionExpired` (form banners) and `errors.api.{network,timeout,unauthorized,forbidden,notFound,rateLimited,server,unknown}` (tech §3.4).
Safety status text: `status.*`. SOS status title/subtitle: `sos.status.<IncidentStatus>.{title,subtitle}`. Notifications: `notifications.*`.

## theme
`colors` (`bg, surface, surfaceRaised, border, borderStrong, text.{primary,secondary,disabled}, primary, onPrimary, danger.{base,strong,text,soft,ring}, success|warning|info.{base,soft}, onFill, scrim`) · `tones[tone].{fg,bg,border,solid}` for `Tone = success|warning|danger|info|neutral|primary` · `typography` (alias `type`) · `space` (`xxs 4, xs 8, sm 12, md 16, lg 24, xl 32, xxl 48, gutter 16`) · `radius` (`sm 8, md 12, lg 16, xl 24, full`) · `size` (`touchMin 48, buttonHeight 52/56/64, icon 24, sosButton 200, appBar 56 …`) · `motion` · `elevation`.
`haptics.{holdStart, holdTick, sosTriggered, countdownTick, sosActive, statusAdvanced, success, error}()`: never throws. `useReducedMotion(): boolean`.

## Layout
| Component | Props | Notes |
|---|---|---|
| `Screen` | `children, scroll=true, keyboard=false, edges=all, header?, footer?, padded=true, refreshControl?, background?, contentStyle?` | Safe area + bg + 16 dp gutters. `keyboard` adds KeyboardAvoidingView (`height`). `footer` is sticky above the keyboard (thumb zone). Scroll has `keyboardShouldPersistTaps="handled"`. Content gap 16. |
| `AppBar` | `title, onBack?, backIcon="back"\|"close", right?: IconAction[], statusDot?: {tone,label}, large?, children?` | `IconAction = {icon, label, onPress, showLabel?, disabled?}`. `large` = Home ("Hi, {firstName}"). |
| `Card` | `title?, children, onPress?, accessibilityLabel?, tone?, right?, style?` | 16 radius, 16 padding, 12 gap. `tone` tints it. |
| `ListRow` | `title, subtitle?, value?, icon?, left?, right?, onPress?, chevron?, danger?, statusDot?, disabled?` | ≥ 56 dp. `danger` for "Log out". |
| `KeyValueRow` | `label, value, caption?` | Read-only pair. |
| `SectionHeader` | `title` | Uppercase group label. |
| `Divider` | `inset?` | |

## Text & icons
| Component | Props |
|---|---|
| `Text` | `variant = display\|countdown\|h1\|h2\|title\|body\|bodySm\|label\|caption\|sosLabel` (default body), `tone = primary\|secondary\|disabled\|danger\|success\|warning\|info\|link\|onPrimary\|onFill`, `color?, align?, weight?` + RN Text props. Font scaling capped per token. |
| `RichText` | Same as Text, `children: string` with `**bold**`. |
| `Icon` | `name: IconName` (MaterialCommunityIcons), `size=24, color`. Decorative (hidden from TalkBack). `TELEGRAM_ICON` = stand-in (MDI has no brand glyphs). |

## Buttons (all: `label, onPress, loading?, loadingLabel?, disabled?, icon?, fullWidth?, size?: md 52\|lg 56\|xl 64, accessibilityLabel?, accessibilityHint?, style?`)
Built-in double-tap guard: presses are ignored while `loading` and for 500 ms after each press.
| Component | Look / use |
|---|---|
| `PrimaryButton` | Filled indigo. One per screen. |
| `SecondaryButton` | Indigo outline. |
| `DangerButton` | Filled red. SOS/destructive only ("Call 112" on SOS screens). |
| `DangerOutlineButton` | Red outline ("Stop sharing"). |
| `NeutralButton` | White outline on dark ("Cancel — I'm OK", `size="xl"`). |
| `TextButton` | `danger?` → red text. 48 dp. |
| `Button` | `variant: primary\|secondary\|danger\|dangerOutline\|neutralOutline\|text\|dangerText` |
| `IconButton` | `icon, accessibilityLabel (required), onPress, label?, color?, disabled?` 48 × 48. |

## Inputs
| Component | Props |
|---|---|
| `TextField` | `label, value, onChangeText, error?, helper?, prefix?, secure?, disabled?, ref?` + any TextInput props (`keyboardType, returnKeyType, onSubmitEditing, onBlur, autoComplete, autoCapitalize, placeholder`). Error replaces helper and is announced. |
| `PasswordField` | TextField with secure + show/hide eye + password autofill. |
| `PhoneField` | "+91" prefix, digits only, max 10, phone keypad, `autoComplete="tel"`. `value` = 10 local digits. |
| `SegmentedChips<V>` | `options: {value,label}[], value, onChange, accessibilityLabel, disabled?` Radio group (share duration). |

## Safety status & SOS
| Component | Props | Notes |
|---|---|---|
| `SafetyStatusBar` | `status: SafetyStatus, onPress, loading?` | `SafetyStatus = {key: SafetyStatusKey, text, more?}`. Keys: `SOS_PENDING, SOS_ACTIVE, SOS_UNDELIVERED, PROBLEM_CRITICAL, OFFLINE, PROBLEM_MINOR, SHARING, READY`. Build `text` with `t("status.…")`. `SAFETY_STATUS_META[key] = {priority, tone, icon}` (lower priority number wins). SOS keys render a solid red bar. |
| `SosHoldButton` | `onTrigger, holdMs=1500, size=200, disabled?, onReleaseEarly?, showHint=true, testID?` | Ring + haptics. Cancels on release, drift > 32 dp outside the button, 2nd finger, gesture steal. Never yields to a ScrollView. TalkBack "activate"/"longpress" triggers immediately (the 5 s countdown is the safety net). Shows the throttled "Keep holding…" hint itself. Call your engine synchronously in `onTrigger`. Touch area = size + 20. |
| `CountdownRing` | `endsAt: Date\|number, totalMs=5000, onElapsed?, size=220, haptic=true` | Pass a **local** time already skew-corrected (e.g. `Date.now() + msUntilServerTime(graceUntil)`). Light haptic per second, TalkBack announcements. Shows "Sending…" at 0. |
| `CountdownOverlay` | `endsAt, totalMs?, onCancel, cancelling?, note?, onElapsed?, onCall112?` | Full SOS Phase A body (chip, ring, title, body, 64 dp "Cancel — I'm OK", trust line). Put inside `<Screen scroll={false}>`. `note` e.g. `t("sos.countdown.cancelOffline")`. |
| `useCountdown(endsAt)` | → `{remainingMs, seconds, done}` | |
| `SosStatusHeader` | `status: PENDING\|ACTIVE\|ACKNOWLEDGED\|EN_ROUTE, since?` | Red header with the status title/subtitle. `since = t("sos.since", {time, elapsed})`. |
| `StatusTimeline` | `status: IncidentStatus, events: {type, at, note?, id?}[], compact?` | 4 steps; times from `ACTIVATED/ACKNOWLEDGED/EN_ROUTE/RESOLVED` events; `NOTE` events indented under the step that was current. `compact` = no pulse (resolved screen). Accepts `IncidentEventDTO[]` directly. |
| `DeliveryList` | `items: {id, guardianName, state: delivered\|failed\|notLinked\|sending}[], onSms?` | Map `NotificationDTO.status`: SENT → delivered, FAILED → failed; linked guardian with no row → sending; unlinked → notLinked. |
| `DeliveryStatusRow` | `item` | Single row. |
| `SosLocationLine` | `text, stale?` | Phase B R4. |
| `SosActionBar` | `onCall112, onImSafe, imSafeLoading?` | 56 dp "Call 112" (red) + "I'm safe". |
| `SosResolvedHero` | `outcome: cancelled\|safe\|late\|resolved, outcomeLabel?` | `outcomeLabel = t("sos.outcome.<Outcome>")` for `resolved`. |

## Home / guardians / share
| Component | Props |
|---|---|
| `ShareCard` | `share?: {expiresAt, lastUpdateAt?} \| null, onStart, onManage, onStop, startDisabled?, startDisabledReason?, starting?, sosActive?, updatedAgo?` (`updatedAgo` = `formatAgo(lastUploadAt)`, ticked by the screen) |
| `GuardiansSummary` | `linked, total, names?, onPress, onAdd, addDisabled?` (total 0 → empty variant with "Add guardian") |
| `GuardianRow` | `guardian: {name, phone \| null, linked}, onPress` (masked phone + Linked/Waiting chip) |
| `Call112Button` | `onPress` (screen opens `tel:112`) |
| `LinkStatusChip` | `linked, size?: md\|lg` |
| `StatusChip` | `tone, label, icon?, size?: md\|lg, solid?` |
| `Badge` | `label, tone?` · `StatusDot`: `tone, pulse?, accessibilityLabel?` · `Avatar`: `initials, size?, tone?` |

## Onboarding & health
| Component | Props |
|---|---|
| `PermissionStepScreen` | `step, total=5, icon, title, body, hint?, status?: granted\|pending, primary: StepAction, secondary?: StepAction, onSkip?, skipLabel?, onBack?, warning?, children?` — a whole screen (renders `Screen`). `StepAction = {label, onPress, loading?, disabled?}`. `children` for `StepList` (battery) or the embedded guardian form (step 5). |
| `StepperHeader` | `step, total=5, onBack?, onSkip?, skipLabel?` |
| `PermissionCard` | `kind: location\|background\|notifications\|battery\|gps\|precise, onFix, loading?` (copy from `permissionCard.*`) |
| `StepList` | `steps: readonly string[]` (supports **bold**) |
| `HealthRow` | `icon, label, value?, state?: ok\|warning\|error\|info\|loading, ok?: boolean, fix?: {label, onPress, loading?}` (Fix shown only when not ok) |

## Feedback & overlays
| Component | Props |
|---|---|
| `Banner` | `message (bold ok), tone?: info\|warning\|danger\|success\|neutral, icon?, action?: {label,onPress,loading?}, secondaryAction?` |
| `ErrorBanner` | `message, action?` — always pass an action (UX P2). |
| `OfflineBanner` | `pending?, message?, action?` |
| `EmptyState` | `icon, title, body?, action?: {label, onPress, disabled?}` |
| `ErrorState` | `message, onRetry, retryLabel?, loading?` |
| `Skeleton` | `variant: row\|bar\|card\|line, count=1, width?` (lists/Health; no centred spinners) |
| `IconCircle` | `icon, tone?, diameter=96` |
| `Sheet` | `visible, title, onClose, children, footer?` (Back/scrim close) |
| `ConfirmDialog` | `visible, title, body?, bodyExtra?, confirmLabel?, confirmTone?: danger\|primary, cancelLabel, defaultAction?: confirm\|cancel (default confirm), onConfirm?, onCancel, confirmLoading?` — default action is first and filled. "End your SOS?" uses `defaultAction="cancel"`. Omit `confirmLabel` for an info dialog ("OK"). |
| `ToastProvider` / `useToast()` | Wrap the app once in `app/_layout.tsx`. `useToast().show(message, { tone?, duration? = 3000 })`. One at a time, queued, above the bottom inset, announced. |
