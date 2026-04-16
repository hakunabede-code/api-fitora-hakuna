let shuttingDown = false

export function isShuttingDown(): boolean {
  return shuttingDown
}

/** Call when SIGTERM/SIGINT shutdown begins so new HTTP work is rejected with 503. */
export function signalShutdown(): void {
  shuttingDown = true
}
