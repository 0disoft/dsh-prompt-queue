// One clock per profile, only for runs enrolled by a committed reservation.
// Busy agents still need observation for cancel and external-input evidence.
export function profileDispatch() {
  const participants = new Set();
  let timer, previous;
  const ready = new Map();
  function drain() {
    const order = [...participants];
    const first = order.indexOf(previous) + 1;
    for (let i = 0, rotated = false; i < order.length; i++) {
      const entry = order[(first + i) % order.length];
      const resolve = ready.get(entry);
      if (!resolve) continue;
      if (!rotated) {
        previous = entry;
        rotated = true;
      }
      resolve();
    }
    ready.clear();
  }
  function poll() {
    for (const entry of participants) {
      entry.tick++;
      if (entry.tick % 4 === 0 || entry.idle()) entry.observe();
    }
  }
  return function join(idle, observe) {
    const entry = { idle, observe, tick: 0 };
    participants.add(entry);
    timer ??= setInterval(poll, 50);
    return {
      turn() {
        return new Promise((resolve) => {
          if (!ready.size) queueMicrotask(drain);
          ready.set(entry, () => resolve(undefined));
        });
      },
      release() {
        participants.delete(entry);
        ready.get(entry)?.();
        ready.delete(entry);
        if (previous === entry) previous = undefined;
        if (!participants.size) {
          clearInterval(timer);
          timer = undefined;
        }
      },
    };
  };
}

// Group only writes that were ready in the same microtask turn. Each request
// still has its own ownership check. Never resolve a save before COMMIT.
export function checkpointWriter(db, records) {
  let pending = [];
  function flush() {
    const work = pending;
    pending = [];
    try {
      db.exec("BEGIN IMMEDIATE");
      for (const job of work) {
        db.exec("SAVEPOINT pq_checkpoint");
        try {
          const result = records.reserve(job.message);
          if (result.error)
            throw Object.assign(Error("Queue state changed"), {
              status: result.error,
            });
          job.result = result;
        } catch (error) {
          if (!db.isTransaction) throw error;
          db.exec("ROLLBACK TO pq_checkpoint");
          job.error = error;
        }
        db.exec("RELEASE pq_checkpoint");
      }
      db.exec("COMMIT");
    } catch (error) {
      try {
        if (db.isTransaction) db.exec("ROLLBACK");
      } catch (rollback) {
        error = new AggregateError([error, rollback]);
      }
      for (const job of work) job.reject(error);
      return;
    }
    for (const job of work) {
      if (job.result) job.resolve(job.result);
      else job.reject(job.error);
    }
  }
  return (message) =>
    new Promise((resolve, reject) => {
      if (!pending.length) queueMicrotask(flush);
      pending.push({ message, resolve, reject });
    });
}
