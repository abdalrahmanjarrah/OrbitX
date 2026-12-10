// Support ticket ordering: open (active) tickets first, closed sink
// below them; within each group, most recent activity first. A reply
// bumps updatedAt (and adds a message), so the ticket rises to the top
// of the active group; closing drops it under every still-open ticket
// even though its updatedAt just became the newest.

export interface SortableSupportTicket {
  status: string;
  updatedAt?: unknown;
  messages?: { createdAt?: number }[] | null;
}

const toEpochMs = (v: unknown): number => {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "object") {
    const maybeDate = v as { toDate?: unknown; seconds?: unknown };
    if (typeof maybeDate.toDate === "function") {
      const d = (maybeDate.toDate as () => Date)().getTime();
      return Number.isNaN(d) ? 0 : d;
    }
    if (typeof maybeDate.seconds === "number") {
      return maybeDate.seconds * 1000;
    }
    return 0;
  }
  const parsed = Date.parse(String(v));
  return Number.isNaN(parsed) ? 0 : parsed;
};

/** Newest known activity: updatedAt, or the latest message if that's newer. */
export function ticketActivityMs(ticket: SortableSupportTicket): number {
  const lastMessageAt = (ticket.messages || []).reduce(
    (max, m) => Math.max(max, m?.createdAt || 0),
    0,
  );
  return Math.max(toEpochMs(ticket.updatedAt), lastMessageAt);
}

export function sortSupportTickets<T extends SortableSupportTicket>(
  tickets: readonly T[],
): T[] {
  const statusRank = (t: T) => (t.status === "open" ? 0 : 1);
  return [...tickets].sort(
    (a, b) => statusRank(a) - statusRank(b) || ticketActivityMs(b) - ticketActivityMs(a),
  );
}
