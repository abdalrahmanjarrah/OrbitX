// Pure helpers for the duel opponent picker. A duel no longer requires
// friendship, so candidates come from two sources: my friends and a name
// search over every profile. Both lists overlap and may include me.
import type { UserData } from "../shared";

export function mergeDuelCandidates(
  selfUid: string,
  ...lists: UserData[][]
): UserData[] {
  const seen = new Set<string>([selfUid]);
  const merged: UserData[] = [];
  for (const list of lists) {
    for (const candidate of list) {
      const uid = candidate?.uid;
      if (!uid || seen.has(uid)) continue;
      seen.add(uid);
      merged.push(candidate);
    }
  }
  return merged;
}
