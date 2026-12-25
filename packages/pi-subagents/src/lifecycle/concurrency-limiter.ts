/**
 * concurrency-limiter.ts — Priority-aware FIFO admission gate for background work.
 *
 * Schedules run closures (thunks) against a dynamic limit, running high-priority
 * tasks ahead of normal tasks and preserving FIFO order within each lane. The
 * limiter knows nothing about agents, IDs, or the manager — it owns only the
 * active count and the pending queues.
 *
 * Every scheduled promise settles: it follows the task's settlement when the
 * task runs, or resolves early if clear() drops it before it starts.
 */

export type SchedulePriority = "high" | "normal";

interface PendingTask {
	start: () => void;
	settle: () => void;
}

export class ConcurrencyLimiter {
	private active = 0;
	private readonly highPending: PendingTask[] = [];
	private readonly pending: PendingTask[] = [];

	constructor(private readonly getLimit: () => number) {}

	/**
	 * Schedule a task to run once a slot is free.
	 * High-priority tasks drain FIFO ahead of normal-priority tasks, which also
	 * drain FIFO among themselves.
	 * Returns a promise that settles with the task, or resolves early if the
	 * task is dropped by clear() before it starts.
	 */
	schedule(task: () => Promise<void>, priority: SchedulePriority = "normal"): Promise<void> {
		const { promise, resolve, reject } = Promise.withResolvers<void>(); // eslint-disable-line @typescript-eslint/no-invalid-void-type -- Promise.withResolvers<void> is valid; rule does not allow void in generic fn call type args
		const lane = priority === "high" ? this.highPending : this.pending;
		lane.push({
			start: () => {
				this.active++;
				task()
					.then(resolve, reject)
					.finally(() => {
						this.active--;
						this.recheck();
					});
			},
			settle: resolve,
		});
		this.recheck();
		return promise;
	}

	/** Start pending tasks until the limit is reached. Call when the limit may have grown. */
	recheck(): void {
		while (this.active < this.getLimit()) {
			const next = this.highPending.shift() ?? this.pending.shift();
			if (!next) break;
			next.start();
		}
	}

	/** Drop all pending tasks, resolving their promises without running them. */
	clear(): void {
		const dropped = [...this.highPending.splice(0), ...this.pending.splice(0)];
		for (const task of dropped) task.settle();
	}
}
