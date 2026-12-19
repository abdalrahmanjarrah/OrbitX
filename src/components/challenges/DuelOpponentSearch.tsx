import { useEffect, useState } from "react";
import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { Search } from "lucide-react";
import { db } from "../../firebase";
import type { UserData } from "../../shared";

// Any رائد can be an opponent now, not only friends: debounce a name
// search over profiles and let the caller merge it with its friend list.
export function useDuelOpponentSearch(selfUid: string) {
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<UserData[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const wanted = term.trim();
    if (wanted.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const snap = await getDocs(
          query(
            collection(db, "profiles"),
            where("displayName", ">=", wanted),
            where("displayName", "<=", wanted + "\uf8ff"),
            limit(20),
          ),
        );
        if (!alive) return;
        setResults(
          snap.docs
            .map((d) => d.data() as UserData)
            .filter((u) => u.uid && u.uid !== selfUid),
        );
      } catch (error) {
        console.error("Duel opponent search failed:", error);
        if (alive) setResults([]);
      } finally {
        if (alive) setSearching(false);
      }
    }, 400);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [term, selfUid]);

  return { term, setTerm, results, searching };
}

export function DuelSearchInput({
  value,
  onChange,
  searching,
  placeholder = "ابحث عن أي رائد بالاسم...",
  autoFocus = false,
}: {
  value: string;
  onChange: (value: string) => void;
  searching: boolean;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  return (
    <div className="relative">
      <Search
        size={16}
        aria-hidden="true"
        className="absolute end-4 top-1/2 -translate-y-1/2 text-gray-500"
      />
      <input
        type="search"
        // eslint-disable-next-line jsx-a11y/no-autofocus -- primary control inside a modal
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full min-h-11 bg-black/30 border border-white/10 rounded-xl pe-10 ps-4 py-2.5 text-white text-sm placeholder:text-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
      />
      {searching && (
        <span className="absolute start-4 top-1/2 -translate-y-1/2 text-[10px] text-gray-400">
          جاري البحث...
        </span>
      )}
    </div>
  );
}
