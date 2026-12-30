import {
  ArrowLeft, ArrowRight, AtSign, BadgeCheck, BookOpen, CalendarDays, Check, CheckCircle2, CreditCard, Eye, EyeOff, GraduationCap,
  Hash, Headset, Hourglass, Key, Landmark, Lock, LockOpen, MailCheck, MessagesSquare, RotateCcwKey, Send, ShieldCheck, ShieldUser, UserLock, UserRoundPlus,
  type LucideIcon,
} from "lucide-react";
import type { CSSProperties } from "react";

/** The icons of the sign-in pages. Part of the page itself, so they show at once, also without internet fonts. */
const SYMBOLS = {
  alternate_email: AtSign, arrow_back: ArrowLeft, arrow_forward: ArrowRight, auto_stories: BookOpen, calendar_today: CalendarDays,
  check: Check, check_circle: CheckCircle2, enhanced_encryption: ShieldCheck, forum: MessagesSquare, hourglass_top: Hourglass,
  how_to_reg: UserRoundPlus, key: Key, lock: Lock, lock_open: LockOpen, lock_person: UserLock, lock_reset: RotateCcwKey,
  mark_email_read: MailCheck,  payments: CreditCard, pin: Hash, school: GraduationCap, send: Send, shield_person: ShieldUser, support_agent: Headset,
  temple_hindu: Landmark, verified: BadgeCheck, visibility: Eye, visibility_off: EyeOff,
} satisfies Record<string, LucideIcon>;

export type SymbolName = keyof typeof SYMBOLS;

export function Symbol({ name, className = "", style }: { name: SymbolName; className?: string; style?: CSSProperties }) {
  const Icon = SYMBOLS[name];
  return <span className={`symbol ${className}`.trim()} style={style} aria-hidden="true"><Icon size="1em" strokeWidth={1.9} /></span>;
}
