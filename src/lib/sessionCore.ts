// sessionCore.ts — قلب جلسة المحطة (النقاء)
//
// دوال حسابية نقية (بلا React، بلا قاعدة بيانات، بلا آثار جانبية) تُستخرج
// كما هي من محرك الجلسة بحيث يبقى السلوك مطابقاً حرفياً، وتُختبر مباشرة.
// كل الدوال هنا يجب أن تبقى خالية من الأخطاء الداخلية: إن فشل إدخال،
// ترجع قيمة آمنة (بدون NaN) ولا ترمي استثناء.

/**
 * يحوّل startTime بكل صيغه المخزنة إلى ميلي ثانية منذ 1970:
 * - ISO string (من serverTimestamp أدق supabaseAdapter)
 * - عدد epoch ms (Date.now())
 * - كائن Timestamp من Firestore (.toDate())
 * - كائن { seconds } (في حال لم يظهر لنا الأسلوب)
 * الفارغ أو التالف يعيد null حتى لا يحسب المتصلون أرقام NaN ("NaN:NaN").
 */
export function resolveStartTimeMs(startTime: any): number | null {
  if (!startTime) return null;
  if (typeof startTime === "string") {
    const ms = new Date(startTime).getTime();
    return isNaN(ms) ? null : ms;
  }
  if (typeof startTime === "number") {
    return isNaN(startTime) ? null : startTime;
  }
  if (typeof startTime.toDate === "function") {
    const t = startTime.toDate();
    const ms = t.getTime();
    return isNaN(ms) ? null : ms;
  }
  const secs = startTime.seconds;
  if (typeof secs !== "number") return null;
  if (isNaN(secs)) return null;
  return secs * 1000;
}

/**
 * ينتج مواعيد فحص AFK عشوائية لجولة تركيز واحدة:
 * - لا فحوصات في أول 10 دقائق (المستخدمون يستقرون).
 * - حتى 3 فحوصات مع فجوات عشوائية طويلة (لا متتالية أبداً).
 * الجولات القصيرة جداً تضمن فحصاً واحداً عشوائياً.
 */
export function generateAfkSchedule(durationSeconds: number): number[] {
  const minStart = 600; // بعد 10 دقائق
  const count = 3;
  const minGap = 300; // 5 دقائق على الأقل بين الفحوصات المتتالية
  const endMargin = 60; // لا يُفعّل في آخر دقيقة
  const latestStart = durationSeconds - endMargin;
  if (latestStart <= minStart) return [];

  const schedule: number[] = [];
  let t = minStart;
  for (let i = 0; i < count; i++) {
    const remaining = count - i - 1;
    const lo = t + (i === 0 ? 0 : minGap);
    const hi = latestStart - remaining * minGap;
    if (hi <= lo) break;
    t = lo + Math.random() * (hi - lo);
    schedule.push(Math.floor(t));
  }

  // الجولات القصيرة جداً لا تتسع لفحوصات متباعدة — بضمن واحد عشوائي.
  if (schedule.length === 0) {
    schedule.push(Math.floor(minStart + Math.random() * (latestStart - minStart)));
  }
  return schedule;
}

/**
 * الثواني المتبقية من جولة بناءً على بدايتها الحقيقية:
 * يدرج فقط بإغلاق ضمن 0 فأعلى (لا أرقام سالبة، لا NaN).
 */
export function computeRemainingSeconds(
  startMs: number,
  durationMs: number,
  nowMs: number,
): number {
  const elapsed = nowMs - startMs;
  return Math.max(0, Math.floor((durationMs - elapsed) / 1000));
}

/**
 * هل المحطة في جولة تركيز الآن؟ ("focus" هي حالة العدّ التنازلي للدراسة)
 */
export function isFocusRound(timerStatus: string | undefined): boolean {
  return timerStatus === "focus";
}

/**
 * هل جولة ما (تركيز أو استراحة) تعمل الآن؟
 * أي حالة غير "idle" تعني أن تايمراً يعمل.
 */
export function isTimerRunning(timerStatus: string | undefined): boolean {
  return timerStatus !== "idle";
}

/**
 * نوع تنبيه لرسالة محطة:
 * - "distraction": عقوبة انصراف (isExitPenalty) — تحذير أحمر.
 * - "presence": رسالة نظام (مثل انضمام/خروج) — تحذير أزرق.
 * - null: رسالة مستخدم عادية (لا تنبيه).
 *
 * الاعتماد على userId === "system" بدل مقارنة النصوص العربية لأن
 * رسائل النظام تُنشأ دائماً بنوع "text" ومعرّف مستخدم "system".
 */
export type StationAlertKind = "distraction" | "presence";

export function classifyStationMessage(msg: {
  isExitPenalty?: boolean;
  userId?: string;
}): StationAlertKind | null {
  if (msg.isExitPenalty) return "distraction";
  if (msg.userId === "system") return "presence";
  return null;
}

/**
 * من يملك حق تشغيل/إيقاف عدّاد المحطة؟
 * صاحب المحطة (والأدمن) دائماً يملك الحق. وإذا غاب صاحب المحطة عن قائمة
 * المشاركين، أي مشارك غير متفرّج يقدر يتولّى العدّ — وإلا ضلّت الجولة
 * طافية بعد خروج صاحبها وما حدا يقدر يوقفها.
 */
export function canControlStationRound(
  room: {
    hostId?: string | null;
    creatorId?: string | null;
    participants?: string[];
  } | null,
  uid: string,
  isAdmin: boolean,
  isSpectator: boolean,
): boolean {
  if (!room) return false;
  if ((room.hostId || room.creatorId) === uid || isAdmin) return true;
  if (isSpectator) return false;
  const hostId = room.hostId || room.creatorId;
  if (!hostId) return false;
  return !(room.participants || []).includes(hostId);
}

/**
 * هل تايمر شغّل وترك مفتوحاً من صاحب غايب لفترة تكفي اعتباره مهجوراً؟
 * الحدّ = ثلاث أضعاف مدة الجولة + ٥ دقائق، حتى ما نقطع جولة نشطة بسبب
 * تأخير بسيط أو اختلاف ساعة. يُستخدم عند نقل القيادة لتصفير العدّ القديم.
 */
export function shouldResetAbandonedRound(
  room: {
    timerStatus?: string;
    startTime?: any;
    timerDuration?: number;
    breakDuration?: number;
  },
  nowMs: number,
): boolean {
  if (!isTimerRunning(room.timerStatus) || !room.startTime) return false;
  const startMs = resolveStartTimeMs(room.startTime);
  if (startMs === null) return false;
  const durationMinutes = isFocusRound(room.timerStatus)
    ? room.timerDuration || 25
    : room.breakDuration || 5;
  const durationMs = durationMinutes * 60 * 1000;
  return nowMs - startMs > durationMs * 3 + 5 * 60 * 1000;
}

/**
 * متى نعرض زر تفعيل إشعارات النزال؟
 * لما المتصفح يدعم الإشعار والإذن لسه ما انطلب. إذا كان مرفوضاً (denied)
 * ما ينفع نعيد الطلب من التطبيق — المستخدم لازم يفتحه من إعدادات المتصفح.
 */
export function isPushOptInNeeded(isSupported: boolean, permission: string): boolean {
  return isSupported && permission === "default";
}