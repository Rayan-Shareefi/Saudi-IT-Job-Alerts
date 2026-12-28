import { whyClosed } from "../src/lib/meter";

/** Said in the log, and on GitHub also on the run's page. */
export function notice(text: string): void {
  console.log(`${process.env.GITHUB_ACTIONS ? "::notice::" : ""}${text}`);
}

/**
 * How a script ends when an error stops it.
 *
 * GitHub emails the owner about every scheduled run that fails. While Supabase
 * had closed the database that was every run, five emails a day (2026-12-26),
 * with nothing to repair: the next run looks again. So a closed database is a
 * pause, and only another error fails the run.
 */
export function endRun(err: unknown): void {
  const closed = whyClosed();
  if (closed) notice(closed);
  else {
    console.error(err);
    // Shown on the run's page: GitHub's email only says that the job failed.
    if (process.env.GITHUB_ACTIONS) console.log(`::error::${String(err instanceof Error ? err.message : err).split("\n")[0]}`);
  }
  process.exitCode = closed ? 0 : 1;
  // A browser or a request still open must not keep a stopped run alive.
  setTimeout(() => process.exit(), 1000).unref();
}
