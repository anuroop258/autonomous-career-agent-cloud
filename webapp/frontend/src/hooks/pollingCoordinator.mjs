// Keep one request in flight per hook, and fence results across view changes.
export function createPollingCoordinator() {
  let generation = 0;
  let active = false;
  let pending = null;
  let running = null;

  function drain() {
    if (running || !pending || !active) return;
    const request = pending;
    pending = null;
    running = request;
    void (async () => {
      try {
        const result = await request.fetch();
        if (active && generation === request.generation) request.success(result);
      } catch (error) {
        if (active && generation === request.generation) request.failure(error);
      } finally {
        if (active && generation === request.generation) request.settled();
        running = null;
        request.resolve();
        drain();
      }
    })();
  }

  return {
    start() { active = true; generation++; },
    stop() {
      active = false;
      generation++;
      if (pending) { pending.resolve(); pending = null; }
    },
    refresh(callbacks, { force = false } = {}) {
      if (!active) return Promise.resolve();
      if (pending) return pending.promise;
      if (running && running.generation === generation && !force) return running.promise;
      let resolve;
      const promise = new Promise(done => { resolve = done; });
      pending = { ...callbacks, generation, promise, resolve };
      drain();
      return promise;
    },
  };
}
