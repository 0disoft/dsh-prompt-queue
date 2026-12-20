import { runRequest } from "./wire.js";
// The profile host is the authority across browser origins. Web Locks also
// prevent two live tabs of the same origin from claiming one session.
export function recoveryStore(post, locks = navigator.locks) {
  const read = (session) => post({ operation: "run", action: "read", session });
  async function acquire(session, record, action, state) {
    if (!locks)
      throw Error("Web Locks가 없어 실행 소유권을 확인할 수 없습니다.");
    const owner = crypto.randomUUID();
    let release;
    const lock = new Promise((resolve, reject) => {
      locks
        .request(
          "dsh-prompt-queue:" + session,
          { ifAvailable: true },
          (handle) => {
            if (!handle) return reject(Error("다른 창에서 실행 중입니다."));
            return new Promise((unlock) => {
              release = unlock;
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
        throw Error("기존 실행이 있습니다. PQ를 다시 열고 복구하세요.");
      let { generation, revision } = expected;
      async function write(action, state) {
        const result = await post(
          runRequest({
            session,
            owner,
            action,
            state,
            expectedRun: record?.state?.runId,
            generation,
            revision,
          }),
        );
        generation = result.generation;
        revision = result.revision;
      }
      await write(action, state);
      return { write, release };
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
