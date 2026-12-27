import { t } from "./i18n.js";

// Store just the opaque receipt key across reloads. A read never posts prompts.
export function createSubmissions(post, storage) {
  const unresolved = new Map();
  const lookups = new Map();
  const key = (session) => "pq.batch." + session;
  function pending(session) {
    if (unresolved.has(session)) return unresolved.get(session);
    try {
      const batchId = storage()?.getItem(key(session));
      if (batchId) return { batchId, status: "unknown" };
    } catch {}
    return null;
  }
  function remember(session, receipt) {
    // A delayed submission reply must not invalidate a retry for the same ID.
    const current = unresolved.get(session);
    if (!receipt || current?.batchId !== receipt.batchId) lookups.delete(session);
    else if (current.status === "wake" && receipt.status === "unknown") return;
    if (receipt) unresolved.set(session, receipt);
    else unresolved.delete(session);
    try {
      if (receipt) storage()?.setItem(key(session), receipt.batchId);
      else storage()?.removeItem(key(session));
    } catch {}
  }
  async function check(session, action = "status") {
    const saved = pending(session);
    if (!saved && action !== "status") return null;
    // Reopening must not supersede a wake or acknowledgement still in flight.
    const current = lookups.get(session);
    if (
      current &&
      current.action !== "status" &&
      current.batchId === saved?.batchId &&
      (action === "status" || action === current.action)
    )
      return current.promise;
    // A session can be reopened while an earlier lookup is in flight.
    // Even a lookup without a batch ID must not resurrect a retired receipt.
    const ticket = { action, batchId: saved?.batchId };
    lookups.set(session, ticket);
    ticket.promise = lookup(session, saved, ticket);
    return ticket.promise;
  }
  async function lookup(session, saved, ticket) {
    let result;
    try {
      result = await post({
        operation: "native",
        session,
        action: ticket.action,
        batchId: ticket.batchId,
      });
      if (lookups.get(session) !== ticket) return null;
    } finally {
      if (lookups.get(session) === ticket) lookups.delete(session);
    }
    if (result.status === "missing") return saved;
    if (result.status === "wake" || result.status === "unknown") {
      remember(session, result);
      return result;
    }
    if (result.added || result.status === "dismissed") remember(session, null);
    return result;
  }
  function uncertain() {
    return Error(
      t(
        "등록 결과를 확인할 수 없습니다. 다시 시도하기 전에 대화와 기본 큐를 확인하세요.",
      ),
    );
  }
  async function send(doc) {
    const { session } = doc;
    if (pending(session)) throw uncertain();
    const batchId = crypto.randomUUID();
    remember(session, { batchId, status: "unknown" });
    let result;
    try {
      result = await post({ ...doc, batchId });
    } catch (error) {
      if (pending(session)?.batchId !== batchId) throw uncertain();
      if (error.rejected) {
        remember(session, null);
        throw error;
      }
      // Response loss: ask about this ID, never repeat the write.
      if (lookups.has(session)) throw uncertain();
      try {
        result = await check(session);
      } catch {
        throw uncertain();
      }
    }
    if (pending(session)?.batchId !== batchId) {
      // Reconciliation can already have cleared this ID and allowed another send.
      if (result?.added === (doc.count ?? doc.texts?.length) && !result?.status)
        return result;
      throw uncertain();
    }
    if (result?.status === "blocked") {
      remember(session, { batchId: result.batchId, status: "unknown" });
      throw uncertain();
    }
    if (result?.status === "wake" || result?.status === "unknown") {
      remember(session, result);
      throw uncertain();
    }
    if (result?.added !== (doc.count ?? doc.texts?.length)) throw uncertain();
    remember(session, null);
    return result;
  }
  return { send, check, pending };
}
