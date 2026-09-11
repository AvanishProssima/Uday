/**
 * Global shutdown signal for coordinating graceful task termination
 * (D3 follow-up #138 — mirrors front's lib/shutdown_signal.ts contract,
 * minus the abort-controller machinery connectors does not need).
 *
 * The SIGTERM handler marks the process as shutting down; the /ready probe
 * answers 503 from then on, so the ALB target group (and anything else
 * routing on readiness) stops sending new traffic while in-flight requests
 * drain inside the stop window.
 */

let isShuttingDown = false;

/**
 * Marks the process as shutting down (drain window open).
 */
export function markShuttingDown(): void {
  isShuttingDown = true;
}

/**
 * Whether the drain window is open — /ready must fail when it is.
 */
export function isInShutdown(): boolean {
  return isShuttingDown;
}
