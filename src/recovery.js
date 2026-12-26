import { t } from "./i18n.js";
import { dictionary, delta } from "./checkpoint.js";
import { runRequest } from "./wire.js";
// Persisted field order can change when applying a patch.
function canonical(state) {
  return JSON.stringify(state, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
}
// The profile host is the authority across browser origins. Web Locks also
// prevent two live tabs of the same origin from claiming one session.
export function recoveryStore(post, locks = navigator.locks) {
  const read = (session) => post({ operation: "run", action: "read", session });
  async function acquire(session, record, action, state) {
    if (typeof locks?.request !== "function")
      throw Error(t("Web Locks가 없어 실행 소유권을 확인할 수 없습니다."));
    const owner = crypto.randomUUID();
    /** @type {() => void} */
    let release;
    const lock = new Promise((resolve, reject) => {
      locks
        .request(
          "dsh-prompt-queue:" + session,
          { ifAvailable: true },
          (handle) => {
            if (!handle) return reject(Error(t("다른 창에서 실행 중입니다.")));
            return new Promise((unlock) => {
              release = () => unlock(undefined);
              resolve();
            });
          },
        )
        .catch(reject);
    });
    await lock;
    try {
      const expected = record ?? (await read(session));
      if (!record && expected.state)
        throw Error(t("기존 실행이 있습니다. PQ를 다시 열고 복구하세요."));
      let { generation, revision } = expected;
      let acknowledged = record?.state;
      async function write(action, state, resultCode) {
        const fields = {
          session,
          owner,
          action,
          ...(expected.summaries && resultCode ? { result: resultCode } : {}),
          expectedRun: record?.state?.runId,
          generation,
          revision,
        };
        let payload;
        if (
          expected.patches === 1 &&
          (action === "start" || action === "save")
        ) {
          const encoding = action === "start" ? "dictionary" : "delta";
          const compact =
            action === "start" ? dictionary(state) : delta(acknowledged, state);
          // Very short/unique texts may cost more when indexed.
          try {
            payload = runRequest({ ...fields, encoding, state: compact });
          } catch {
            payload = runRequest({ ...fields, state });
          }
        } else
          payload = runRequest({
            ...fields,
            state: action === "recover" ? undefined : state,
          });
        const nextGeneration =
          generation + Number(["start", "recover", "discard"].includes(action));
        const nextRevision = revision + 1;
        let result;
        try {
          result = await post(payload);
          if (
            result.revision !== nextRevision ||
            result.generation !== nextGeneration
          )
            throw Error(t("저장 응답 불일치"));
        } catch (error) {
          // Read-only reconciliation. Even a matching record cannot authorise
          // sending a prompt when its checkpoint acknowledgement was lost.
          let actual;
          try {
            actual = await read(session);
          } catch {}
          const matches =
            actual?.revision === nextRevision &&
            actual?.generation === nextGeneration;
          // Only terminal deletes can be confirmed without a receipt.
          if (
            matches &&
            actual?.state === null &&
            (action === "clear" || action === "discard")
          ) {
            result = actual;
          } else if (
            state &&
            matches &&
            actual.state?.runId === state.runId &&
            canonical(actual.state) === canonical(state)
          ) {
            throw Error(
              t(
                "저장 응답이 유실되었습니다. 저장본을 확인했으며 자동 전송은 중단했습니다.",
              ),
              { cause: error },
            );
          } else throw error;
        }
        generation = result.generation;
        revision = result.revision;
        if (action === "start" || action === "save") acknowledged = state;
      }
      await write(action, state);
      return {
        write,
        release,
        transfer: (count) =>
          post({
            operation: "native",
            action: "transfer",
            session,
            owner,
            generation,
            revision,
            count,
          }),
        failed: expected.summaries
          ? () =>
              post({
                operation: "run",
                action: "failed",
                session,
                owner,
                generation,
                revision,
              })
          : undefined,
      };
    } catch (e) {
      release();
      throw e;
    }
  }
  return {
    read,
    acquire,
    async held(session) {
      if (!locks?.query) return false;
      const { held } = await locks.query();
      return held.some((lock) => lock.name === "dsh-prompt-queue:" + session);
    },
    async discard(id, record) {
      const handle = await acquire(id, record, "discard");
      handle.release();
    },
  };
}
