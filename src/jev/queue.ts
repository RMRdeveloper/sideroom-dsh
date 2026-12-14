export const MAX_QUEUED_REVIEWS = 16;

export interface ReviewJob {
  key: string;
  dependencies?: readonly string[];
  signal?: AbortSignal;
  run: (signal: AbortSignal) => Promise<void>;
}

interface QueuedReview extends ReviewJob {
  controller: AbortController;
  signal: AbortSignal;
  dependencySet: Set<string>;
}

function matches(job: QueuedReview, path: string): boolean {
  return job.key === path || job.dependencySet.has(path);
}

export class JevReviewQueue {
  private readonly queued = new Map<string, QueuedReview>();
  private readonly running = new Map<QueuedReview, Promise<void>>();
  private readonly waiting = new Map<QueuedReview, Promise<void>>();
  private readonly limit: () => number;
  private failures: unknown[] = [];

  constructor(limit: () => number = () => 1) {
    this.limit = limit;
  }

  enqueue(job: ReviewJob): Promise<void> {
    this.invalidate(job.key);
    const review = this.reviewFor(job);
    if (this.queued.size >= MAX_QUEUED_REVIEWS) {
      const wait = this.enqueueWhenReady(review);
      this.waiting.set(review, wait);
      return wait;
    }
    this.queued.set(job.key, review);
    this.pump();
    return Promise.resolve();
  }

  addDependencies(key: string, dependencies: readonly string[]): void {
    for (const job of this.allJobs()) {
      if (job.key !== key) {
        continue;
      }
      for (const dependency of dependencies) {
        job.dependencySet.add(dependency);
      }
    }
  }

  invalidate(path: string): void {
    for (const job of this.allJobs()) {
      if (!matches(job, path)) {
        continue;
      }
      job.controller.abort();
      this.queued.delete(job.key);
    }
  }

  cancel(): void {
    for (const job of this.allJobs()) {
      job.controller.abort();
    }
    this.queued.clear();
    this.waiting.clear();
    this.failures = [];
  }

  async drain(): Promise<void> {
    while (this.running.size > 0 || this.waiting.size > 0 || this.queued.size > 0) {
      const pending = [...this.running.values(), ...this.waiting.values()];
      if (pending.length === 0) {
        this.pump();
        continue;
      }
      await Promise.race(pending);
    }
    if (this.failures.length > 0) {
      const failures = this.failures;
      this.failures = [];
      throw new AggregateError(failures, 'Jev background review failed');
    }
  }

  private allJobs(): QueuedReview[] {
    return [
      ...this.queued.values(),
      ...this.running.keys(),
      ...this.waiting.keys(),
    ];
  }

  private reviewFor(job: ReviewJob): QueuedReview {
    const controller = new AbortController();
    const signal
      = job.signal === undefined
        ? controller.signal
        : AbortSignal.any([controller.signal, job.signal]);
    return {
      ...job,
      controller,
      signal,
      dependencySet: new Set(job.dependencies ?? []),
    };
  }

  private async enqueueWhenReady(job: QueuedReview): Promise<void> {
    try {
      while (
        this.queued.size >= MAX_QUEUED_REVIEWS
        && this.running.size > 0
        && !job.signal.aborted
      ) {
        await Promise.race([...this.running.values()]);
      }
      if (!job.signal.aborted) {
        this.queued.set(job.key, job);
        this.pump();
      }
    } finally {
      this.waiting.delete(job);
    }
  }

  private pump(): void {
    const limit = Math.max(1, Math.floor(this.limit()));
    while (this.running.size < limit && this.queued.size > 0) {
      const next = this.queued.entries().next().value;
      if (next === undefined) {
        return;
      }
      const [key, job] = next;
      this.queued.delete(key);
      if (job.signal.aborted) {
        continue;
      }
      const promise = Promise.resolve()
        .then(() => (job.signal.aborted ? undefined : job.run(job.signal)))
        .catch((error: unknown) => {
          if (!job.signal.aborted) {
            this.failures.push(error);
          }
        })
        .finally(() => {
          this.running.delete(job);
          this.pump();
        });
      this.running.set(job, promise);
    }
  }
}
