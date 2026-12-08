import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// ISO date (yyyy-mm-dd) of the Monday that starts the current local week.
export function getWeekStartISO(date: Date = new Date()): string {
  const d = new Date(date);
  const day = d.getDay(); // 0=Sunday ... 6=Saturday
  const daysSinceMonday = (day + 6) % 7; // Monday=0 ... Sunday=6
  d.setDate(d.getDate() - daysSinceMonday);
  // Local Monday as YYYY-MM-DD — matches the server-side week stamps
  // written by grant_xp (date_trunc('week') at UTC) closely enough that
  // equality checks line up for the whole week in every timezone.
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

export function getWeekLabel(date: Date = new Date()): string {
  const start = new Date(getWeekStartISO(date));
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  return start.toLocaleDateString("ar-EG", { day: "numeric", month: "long" });
}

/**
 * يحوّل أي صيغة طابع زمني مخزّن إلى ميلي ثانية منذ 1970:
 * - string (ISO) / number (epoch ms) / كائن Firestore Timestamp (.toDate())
 * - كائن { seconds, nanos } — غير موجود/تالف يعيد 0 ليبقى العرض آمناً.
 * هذا هو المسار الوحيد الموحّد لقراءة الطوابع الزمنية (بدل تكرار المنطق
 * في كل واجهة). لا يرمي استثناء أبداً.
 */
export function toMs(v: any): number {
  if (!v) return 0;
  if (typeof v === "string" || typeof v === "number") return Number(v) || 0;
  if (typeof v.toDate === "function") return v.toDate().getTime() || 0;
  const secs = v.seconds;
  if (typeof secs === "number") return secs * 1000 + (v.nanos ?? 0) / 1e6;
  return 0;
}

/**
 * يعرض ثوانٍ كساعة م:ث (مثال 18:42). الثواني السالبة أو NaN تُصفَّر ليبقى
 * العرض ممتناً، والتنسيق منسّق بحيث تُعرض الثواني برقمين دائماً.
 */
export function formatSecondsToClock(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) seconds = 0;
  const whole = Math.floor(seconds);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

/**
 * عدد الدقائق الكاملة من عدد ثوانٍ (تُجاهل كسور الدقيقة).
 */
export function secondsToWholeMinutes(seconds: number): number {
  if (!isFinite(seconds) || seconds < 0) return 0;
  return Math.floor(seconds / 60);
}

