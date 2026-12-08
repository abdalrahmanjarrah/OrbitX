/**
 * User preferences that used to live only in localStorage (language, theme,
 * personal focus tasks, study link, seen flags...). They now sync to the
 * signed-in user's own row (users.extra, owner-only readable) so they
 * follow the account across devices. Writes are debounced/coalesced into a
 * single updateDoc of top-level unknown fields, which the relational
 * adapter routes into the extra JSONB column server-side. Local storage
 * remains the instant mirror; the server is the durable copy.
 */
import { db, updateDoc } from "../firebase";
import { doc } from "firebase/firestore";

export interface FocusTaskPref {
  id: string;
  text: string;
  done: boolean;
}

export interface UserPrefs {
  focusTasks?: FocusTaskPref[];
  studyLink?: string;
  lang?: string;
  theme?: string;
  hasSeenTour?: boolean;
  onboardingDismissed?: boolean;
  whatsNewVersion?: string;
  readGlobalNotifs?: string[];
  seenAdminAlerts?: string[];
  blockedUserIds?: string[];
}

const PREF_KEYS: (keyof UserPrefs)[] = [
  "focusTasks",
  "studyLink",
  "lang",
  "theme",
  "hasSeenTour",
  "onboardingDismissed",
  "whatsNewVersion",
  "readGlobalNotifs",
  "seenAdminAlerts",
  "blockedUserIds",
];

export function prefsFromUser(user: any): UserPrefs {
  const prefs: UserPrefs = {};
  if (!user || typeof user !== "object") return prefs;
  for (const key of PREF_KEYS) {
    if (user[key] !== undefined) (prefs as any)[key] = user[key];
  }
  return prefs;
}

let pendingUid: string | null = null;
let pendingPatch: Partial<UserPrefs> = {};
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flushPendingPrefs() {
  flushTimer = null;
  if (!pendingUid) return;
  const uid = pendingUid;
  const patch = pendingPatch;
  pendingUid = null;
  pendingPatch = {};
  if (Object.keys(patch).length === 0) return;
  updateDoc(doc(db, "users", uid), patch).catch((e) => {
    // Keep the patch queued: a failed flush must not silently lose prefs
    // (the adapter's local fallback alone never reaches other devices).
    console.warn("[userPrefs] flush failed; patch kept for next flush", e);
    if (!pendingUid || pendingUid === uid) {
      pendingUid = uid;
      pendingPatch = { ...patch, ...pendingPatch };
    }
  });
}

/** Queue a preferences patch for the signed-in user (debounced, coalesced). */
export function queueUserPrefs(uid: string | undefined | null, patch: Partial<UserPrefs>) {
  if (!uid) return;
  // A different user took over: flush the previous user's patch first.
  if (pendingUid && pendingUid !== uid) flushPendingPrefs();
  pendingUid = uid;
  pendingPatch = { ...pendingPatch, ...patch };
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(flushPendingPrefs, 700);
}

/** Flush any queued prefs immediately (tour seen, onboarding dismiss). */
export function flushUserPrefs() {
  if (flushTimer) clearTimeout(flushTimer);
  flushPendingPrefs();
}

// Last-chance flush when the tab goes away (debounced writes otherwise
// die with the tab and never reach the server).
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => flushPendingPrefs());
}
