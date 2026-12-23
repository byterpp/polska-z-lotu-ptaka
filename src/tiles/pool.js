/** A few workers and a queue of jobs; each job is a promise. */
export class WorkerPool {
  constructor(size, make) {
    this.next = 1;
    this.jobs = new Map();
    this.workers = Array.from({ length: size }, () => {
      const slot = { worker: make(), load: 0 };
      slot.worker.onmessage = ({ data }) => {
        const job = this.jobs.get(data.id);
        if (!job) return;
        this.jobs.delete(data.id);
        slot.load--;
        if (data.error) job.reject(new Error(data.error));
        else job.resolve(data.result);
      };
      return slot;
    });
  }

  run(job, signal) {
    const slot = this.workers.reduce((a, b) => (b.load < a.load ? b : a));
    const id = this.next++;
    slot.load++;
    slot.worker.postMessage({ ...job, id });
    return new Promise((resolve, reject) => {
      this.jobs.set(id, { resolve, reject });
      signal?.addEventListener('abort', () => {
        if (!this.jobs.delete(id)) return;
        slot.load--;
        slot.worker.postMessage({ id, cancel: true });
        reject(signal.reason);
      }, { once: true });
    });
  }
}
