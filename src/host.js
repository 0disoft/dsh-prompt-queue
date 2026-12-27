import { t } from "./i18n.js";

// DSH 0.3.0-rc.4. A receipt and a completed turn are independent signals.
export function lastSeq(source) {
  const entries = source.getSnapshot().entries;
  for (let i = entries.length - 1; i >= 0; i--)
    if (entries[i].type === "event") {
      const seq = entries[i].event?.seq;
      if (!Number.isSafeInteger(seq))
        throw Error(t("DSH 이벤트 순서를 확인할 수 없습니다."));
      return seq;
    }
  return -1;
}
// Only the last durable assistant message in the matched turn can qualify.
function finding(data, turn) {
  const message = data?.message;
  if (
    !data ||
    data.turn !== turn ||
    data.interrupted ||
    message?.role !== "assistant" ||
    !Array.isArray(message.content)
  )
    return false;
  let text = "";
  for (const block of message.content) {
    if (block?.type === "reasoning") continue;
    if (block?.type !== "text" || typeof block.text !== "string") return false;
    text += block.text;
  }
  const lines = text.trimEnd().split(/\r?\n/);
  const marker = lines.pop();
  // Preserve indentation until Markdown code examples have been ruled out.
  if (!marker || /^(?: {4}| {0,3}\t)/.test(marker)) return "invalid";
  const last = marker.trim();
  if (
    lines.some(
      (line) =>
        line.includes('"pq_result"') || /^(?:```|~~~)/.test(line.trimStart()),
    )
  )
    return "invalid";
  if (last === '{"pq_result":"none"}') return "none";
  return last === '{"pq_result":"found"}' ? "found" : "invalid";
}

export function requireHost(binding) {
  const { session, eventSource } = binding;
  const inbox = session?.projections?.faceOf?.("inbox");
  if (
    ![session, eventSource, inbox].every(
      (x) =>
        typeof x?.getSnapshot === "function" &&
        typeof x.subscribe === "function",
    ) ||
    !["beginSubmission", "prompt", "cancel"].every(
      (key) => typeof session[key] === "function",
    ) ||
    !Array.isArray(eventSource.getSnapshot()?.entries)
  )
    throw Error(t("DSH 세션·이벤트·취소 계약을 확인할 수 없습니다."));
  return inbox;
}

// Keep live errors descriptive, but expose only bounded evidence to recovery.
export class OutcomeError extends Error {
  constructor(evidence, message) {
    super(message);
    this.evidence = evidence;
  }
}

// DSH also emits user/message for injected context. Such events never
// establish ownership; a prompt still needs its own matching request ID.
export function isTurnContext(source) {
  if (!source || source.rpcId !== undefined) return false;
  switch (source.kind) {
    case "runtime-context":
    case "skill-catalog":
    case "time-context":
    case "ptc-mode":
      return true;
    case "agent-instructions":
    case "chatgpt-connect-advisor":
    case "skill-invocation":
      return source.form === "instructions";
    case "compact-checkpoint":
      return (
        typeof source.compactionId === "string" &&
        source.compactionId.length > 0
      );
    case "todo-reminder":
      return source.form === "snapshot";
    case "model-selection":
    case "tool-jobs":
    case "plan-mode":
      return source.form === "notice";
    default:
      return false;
  }
}

// A stateless scan remains authoritative for recovery, cancellation and commit.
export function outcome(source, after, id) {
  return scan(source.getSnapshot().entries, after, id).result;
}

// Keep the cursor local to one RPC. Only extend an append-only snapshot.
// Replacement, compaction, sequence gaps and terminal decisions use a full scan.
export function trackOutcome(source, after, id) {
  let cursor;
  return () => {
    const entries = source.getSnapshot().entries;
    const previous = cursor;
    cursor = undefined;
    if (
      previous?.last &&
      previous.seq > after &&
      entries === previous.entries &&
      entries.length >= previous.length &&
      (!previous.start ||
        entries[previous.start.index] === previous.start.entry) &&
      (!previous.owner ||
        (entries[previous.owner.index] === previous.owner.entry &&
          previous.owner.entry.event.data?.source?.rpcId === id)) &&
      entries[previous.length - 1]?.event === previous.last &&
      previous.last.seq === previous.seq
    ) {
      if (entries.length === previous.length && !previous.result.completed) {
        cursor = previous;
        return previous.result;
      }
      if (!previous.result.completed)
        cursor = scan(entries, after, id, previous);
    }
    cursor ??= scan(entries, after, id);
    return cursor.result;
  };
}

function scan(entries, after, id, previous) {
  let start = previous?.length ?? entries.length;
  if (!previous) {
    while (start > 0) {
      const entry = entries[start - 1];
      if (entry.type === "event") {
        if (!Number.isSafeInteger(entry.event?.seq))
          throw new OutcomeError(
            "sequence",
            t("DSH 이벤트 순서를 확인할 수 없습니다."),
          );
        if (entry.event.seq <= after) break;
      }
      start--;
    }
    // A contiguous-looking suffix cannot replace the boundary captured
    // before submission. Compaction may have removed that evidence.
    if (after >= 0 && entries[start - 1]?.event?.seq !== after)
      throw new OutcomeError(
        "sequence",
        t("DSH 이벤트 순서를 확인할 수 없습니다."),
      );
  }
  let { turn, final, matched = false, seq: lastSeq } = previous ?? {};
  let turnStart = previous?.start,
    owner = previous?.owner;
  let foreign = previous?.foreign ?? false;
  let endSeq,
    followed = false,
    completed = false;
  for (let i = start; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.type !== "event") continue;
    const { type, data, seq } = entry.event ?? {};
    if (
      previous &&
      (!Number.isSafeInteger(seq) || seq !== lastSeq + 1 || type === "turn/end")
    )
      return null;
    // A missing interval can hide an intervening request even with a
    // matching RPC and end marker. DSH histories start at zero or one.
    if (
      seq !== (lastSeq ?? after) + 1 &&
      !(lastSeq === undefined && after === -1 && seq === 1)
    )
      throw new OutcomeError(
        "sequence",
        t("DSH 이벤트 순서를 확인할 수 없습니다."),
      );
    lastSeq = seq;
    // A manual turn may start before the previous receipt/idle update arrives.
    if (completed && type === "turn/start") {
      followed = true;
      break;
    }
    if (type === "turn/start") {
      if (turn !== undefined)
        throw new OutcomeError("conflict", t("다른 턴이 시작되었습니다."));
      if (data.turn == null)
        throw new OutcomeError("conflict", t("DSH 턴 번호가 없습니다."));
      turn = data.turn;
      turnStart = { index: i, entry };
    } else if (type === "agent/inbox/spliced") {
      // An entry can be withdrawn before the next inbox snapshot. Keep
      // completion evidence, but require confirmation before advancing.
      if (
        inboxQueues.includes(data?.target) &&
        Array.isArray(data.inserted) &&
        data.inserted.some((m) => foreignSource(data.target, m?.source, id))
      )
        foreign = true;
    } else if (type === "assistant/message") {
      // Accept a delayed final only immediately after its own end marker.
      // Never bridge intervening events or replace an existing final.
      if (
        completed &&
        !final &&
        seq === endSeq + 1 &&
        data?.turn === turn &&
        !data.interrupted
      ) {
        final = data;
        endSeq = seq;
      } else final = matched && !completed ? data : undefined;
    } else if (
      type === "assistant/attempt" ||
      type === "step/start" ||
      type === "tool/result"
    ) {
      final = undefined;
    } else if (type === "user/message") {
      if (isTurnContext(data.source)) continue;
      if (turn === undefined || matched || data.source?.rpcId !== id)
        throw new OutcomeError(
          "conflict",
          t("다른 입력 또는 불완전한 기록을 감지했습니다."),
        );
      matched = true;
      owner = { index: i, entry };
    } else if (type === "turn/end") {
      if (data.reason?.kind !== "completed")
        throw new OutcomeError(
          matched && turn === data.turn && data.reason?.kind
            ? "interrupted"
            : "conflict",
          t("턴 종료 · ") + (data.reason?.kind ?? "unknown"),
        );
      if (!matched || turn !== data.turn)
        throw new OutcomeError(
          "conflict",
          t("턴과 요청을 확인할 수 없습니다."),
        );
      completed = true;
      endSeq = seq;
    }
  }
  const last = entries.at(-1);
  const result = describeOutcome({
    matched,
    completed,
    followed,
    foreign,
    endSeq,
    final,
    turn,
  });
  return {
    entries,
    length: entries.length,
    foreign,
    start: turnStart,
    owner,
    last: last?.type === "event" ? last.event : null,
    seq: lastSeq,
    turn,
    final,
    matched,
    result,
  };
}

function describeOutcome({
  matched,
  completed,
  followed,
  foreign,
  endSeq,
  final,
  turn,
}) {
  const verdict = completed ? finding(final, turn) || "invalid" : undefined;
  return {
    matched,
    endSeq,
    completed,
    followed,
    foreign,
    // Keep the matched result for history, but never skip across manual input.
    none: !foreign && !followed && verdict === "none",
    verdict,
    sameTurn: final?.turn === turn && !final?.interrupted,
    hasFinal:
      final?.message?.role === "assistant" &&
      Array.isArray(final.message.content),
  };
}

// A new cursor alone does not imply that someone submitted a prompt.
// Require a continuous suffix back to the known boundary, even after compaction.
export function quietSince(source, after) {
  const { entries } = source.getSnapshot();
  let newer;
  for (let i = entries.length - 1; i >= 0; i--) {
    const { type, event } = entries[i];
    if (type !== "event") continue;
    if (
      !Number.isSafeInteger(event?.seq) ||
      (newer !== undefined && newer !== event.seq + 1)
    )
      return false;
    if (event.seq <= after) return event.seq === after;
    newer = event.seq;
    if (
      [
        "session/title",
        "session/title-llm-request",
        "session-log-deepseek/delivery-accepted",
      ].includes(event.type)
    )
      continue;
    if (event.type === "user/message" && isTurnContext(event.data?.source))
      continue;
    if (
      event.type === "agent/inbox/spliced" &&
      event.data?.target === "next-step" &&
      Array.isArray(event.data.inserted) &&
      event.data.inserted.length &&
      !event.data.removedCount &&
      event.data.inserted.every((m) => isTurnContext(m?.source))
    )
      continue;
    return false;
  }
  return after === -1 && (newer === undefined || newer === 0 || newer === 1);
}

export function cleanHistory(snapshot) {
  return (
    !snapshot.historyWasPartial &&
    snapshot.historyLoadStatus !== "error" &&
    snapshot.historyLoadStatus !== "loading" &&
    !snapshot.promptError &&
    !snapshot.lastAgentError
  );
}

// Recheck after storage and ownership boundaries. A later turn, including a
// completed manual one, invalidates the permission to advance automatically.
export function verifiedTurn(binding, proof) {
  if (
    !proof ||
    typeof proof.requestId !== "string" ||
    !proof.requestId.trim() ||
    !Number.isSafeInteger(proof.after) ||
    !cleanHistory(binding.session.getSnapshot())
  )
    return null;
  try {
    const { result, foreign } = scan(
      binding.eventSource.getSnapshot().entries,
      proof.after,
      proof.requestId,
    );
    if (
      foreign ||
      !result.matched ||
      !result.completed ||
      result.followed ||
      (proof.conditional && !result.hasFinal) ||
      !quietSince(binding.eventSource, result.endSeq)
    )
      return null;
    return result;
  } catch {
    return null;
  }
}

function foreignSource(target, source, id) {
  return (
    !(target === "next-step" && isTurnContext(source)) &&
    (!id || source?.rpcId !== id)
  );
}

function hasForeignSubmission(submissions, id) {
  return submissions.some((entry) => !id || entry.requestId !== id);
}

export function foreignPending(snapshot, q, id) {
  return (
    !Array.isArray(snapshot.pendingSubmissions) ||
    !q ||
    hasForeignSubmission(snapshot.pendingSubmissions, id) ||
    inboxQueues.some(
      (k) =>
        q[k] != null &&
        (!Array.isArray(q[k]) ||
          q[k].some((m) => foreignSource(k, m?.source, id))),
    )
  );
}

const inboxQueues = ["next-turn", "next-step"];

/** @typedef {{ running: boolean, awaitingFirstTurn?: boolean, pendingSubmissions: readonly unknown[] }} Activity */
/** @typedef {Record<string, readonly unknown[] | undefined>} Inbox */

/** @param {Activity} snapshot */
export function turnActive(snapshot) {
  return snapshot.running || snapshot.awaitingFirstTurn;
}

/**
 * Recovery can detect a busy session before its inbox is available.
 * Live checks reuse the inbox snapshot already checked for foreign requests.
 * @param {{projections: {faceOf(name: "inbox"): {getSnapshot(): Inbox | undefined}}}} session
 * @param {Activity} snapshot
 * @param {Inbox} [inboxSnapshot]
 */
export function isSessionBusy(session, snapshot, inboxSnapshot) {
  if (turnActive(snapshot) || snapshot.pendingSubmissions.length) return true;
  const queue =
    inboxSnapshot ?? session.projections.faceOf("inbox").getSnapshot();
  return inboxQueues.some((key) => !!queue?.[key]?.length);
}

export function check(session, inbox, id, hold, { preparing = false } = {}) {
  const s = session.getSnapshot();
  if (s.openState !== "open" || s.removed || s.subagent)
    throw Error(t("열려 있는 기본 세션에서 실행하세요."));
  const q = inbox.getSnapshot();
  if (
    !Array.isArray(s.pendingSubmissions) ||
    typeof s.running !== "boolean" ||
    !q ||
    inboxQueues.some((k) => q[k] != null && !Array.isArray(q[k]))
  )
    throw Error(t("DSH 대기열 상태를 확인할 수 없습니다."));
  if (
    hasForeignSubmission(s.pendingSubmissions, id) ||
    // Before submission even injected context must drain. During a turn
    // use the same ownership rules as recovery and event replay.
    inboxQueues.some((k) =>
      q[k]?.some(({ source }) =>
        preparing ? source?.rpcId !== id : !id || foreignSource(k, source, id),
      ),
    )
  ) {
    if (!hold)
      throw new OutcomeError("pending", t("다른 대기 메시지가 있습니다."));
    hold();
  }
  if (!id && turnActive(s))
    throw new OutcomeError("busy", t("현재 턴이 끝난 뒤 실행하세요."));
  if (id && (s.promptError || s.lastAgentError))
    throw Error(t("DSH 오류를 확인하세요."));
  return !isSessionBusy(session, s, q);
}

export function requestId(submission) {
  const id = submission?.requestId;
  if (
    typeof id !== "string" ||
    !id.trim() ||
    typeof submission.abandon !== "function"
  )
    throw Error(t("DSH 요청 ID 또는 철회 계약을 확인할 수 없습니다."));
  return id;
}
