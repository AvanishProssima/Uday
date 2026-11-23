const QUEUE_VERSION = 1;

export const QUEUE_NAME = `whatsapp-queue-v${QUEUE_VERSION}`;

/** The global due-date sweep: one Temporal schedule, a 15-minute interval. */
export const SWEEP_SCHEDULE_ID = "whatsapp-due-date-sweep-schedule";
export const SWEEP_INTERVAL_MINUTES = 15;

export const TASK_ASSIGNMENT_DELAY_MS = 5_000;
