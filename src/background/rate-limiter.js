/**
 * Concurrency-limited, spacing-aware async queue with in-flight deduplication.
 * Prevents hammering free translation endpoints during rapid Discord scrolling.
 */
export class RateLimiter {
  constructor({ maxConcurrent = 3, minIntervalMs = 120 } = {}) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
    this.minIntervalMs = Math.max(0, minIntervalMs);
    this.activeCount = 0;
    this.lastStartTime = 0;
    this.queue = [];
    this.inFlight = new Map();
    this.timer = null;
  }

  /**
   * Enqueue a task. If `dedupeKey` is already running or queued, returns the shared Promise.
   */
  enqueue(taskFn, dedupeKey = null) {
    if (dedupeKey && this.inFlight.has(dedupeKey)) {
      return this.inFlight.get(dedupeKey);
    }

    const promise = new Promise((resolve, reject) => {
      this.queue.push({ taskFn, dedupeKey, resolve, reject });
      this._schedule();
    });

    if (dedupeKey) {
      this.inFlight.set(dedupeKey, promise);
      promise.finally(() => {
        if (this.inFlight.get(dedupeKey) === promise) {
          this.inFlight.delete(dedupeKey);
        }
      });
    }

    return promise;
  }

  _schedule() {
    if (this.activeCount >= this.maxConcurrent || this.queue.length === 0) {
      return;
    }

    const now = Date.now();
    const waitMs = Math.max(0, this.lastStartTime + this.minIntervalMs - now);

    if (waitMs > 0) {
      if (!this.timer) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this._schedule();
        }, waitMs);
      }
      return;
    }

    const item = this.queue.shift();
    if (!item) return;

    this.activeCount += 1;
    this.lastStartTime = Date.now();

    Promise.resolve()
      .then(() => item.taskFn())
      .then(item.resolve, item.reject)
      .finally(() => {
        this.activeCount -= 1;
        this._schedule();
      });

    if (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      this._schedule();
    }
  }

  clearPending(reason = new Error('Queue cleared')) {
    const pending = this.queue.splice(0, this.queue.length);
    for (const item of pending) {
      item.reject(reason);
    }
  }

  get pendingCount() {
    return this.queue.length;
  }
}
