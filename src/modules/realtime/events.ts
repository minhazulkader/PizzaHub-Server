import type { Response } from "express";

/**
 * In-memory SSE subscriber registry. Recipients are resolved server-side
 * from trusted database records (never from client-supplied IDs/roles);
 * payloads carry only minimal identifiers/status, never sensitive data.
 */
interface Subscriber {
  id: number;
  userId: string | null;
  role: string | null;
  res: Response;
}

const subscribers = new Set<Subscriber>();
let nextId = 0;

export function subscribe(userId: string | null, role: string | null, res: Response): () => void {
  const sub: Subscriber = { id: ++nextId, userId, role, res };
  subscribers.add(sub);
  return () => {
    subscribers.delete(sub);
  };
}

function send(sub: Subscriber, type: string, payload: unknown): void {
  try {
    sub.res.write(`event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`);
  } catch {
    subscribers.delete(sub);
  }
}

export function publishToUsers(userIds: string[], type: string, payload: unknown = {}): void {
  const targets = new Set(userIds.filter(Boolean));
  if (targets.size === 0) return;
  for (const sub of subscribers) {
    if (sub.userId && targets.has(sub.userId)) send(sub, type, payload);
  }
}

export function publishToRole(role: string, type: string, payload: unknown = {}): void {
  for (const sub of subscribers) {
    if (sub.role === role) send(sub, type, payload);
  }
}

/** Menu change notices safe for every subscriber (incl. anonymous browse views). */
export function publishPublic(type: string, payload: unknown = {}): void {
  for (const sub of subscribers) send(sub, type, payload);
}

/** Terminate a user's live connections (e.g. immediately after blocking). */
export function closeUserConnections(userId: string): void {
  for (const sub of [...subscribers]) {
    if (sub.userId === userId) {
      try { sub.res.end(); } catch { /* already closed */ }
      subscribers.delete(sub);
    }
  }
}
