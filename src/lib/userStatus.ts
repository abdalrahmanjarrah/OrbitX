// userStatus.ts — تحديث الحالة الظاهرة للمستخدم (السطر الموحّد)
//
// "إيش الذي يعمله المستخدم الآن؟" — كل نقاط تحديث الـ currentActivity
// في الموقع تمرّ من هنا حتى يبقى التجديد بمكان واحد قابل للتتبع.

import { db } from "../firebase";
import { doc, updateDoc } from "firebase/firestore";

export async function setUserActivity(uid: string, activity: string): Promise<void> {
  await updateDoc(doc(db, "users", uid), { currentActivity: activity });
}