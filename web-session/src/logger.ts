// GEN8: this workspace's logger — JSON lines to stdout/stderr. The front
// family's shared logger is workspace-scoped and would drag a cross-workspace
// dependency into a standalone service; same output shape, local ownership.
export type LogFields = Record<string, unknown>;

export function log(fields: LogFields): void {
  process.stdout.write(JSON.stringify(fields) + "\n");
}

export function logError(fields: LogFields): void {
  process.stderr.write(JSON.stringify(fields) + "\n");
}
