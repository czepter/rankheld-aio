/**
 * One site health job per property and UTC day. The worker runs two jobs at a
 * time, so a second job for the same property (a manual trigger beside the
 * nightly cron) would inspect the same pages twice. BullMQ keeps one job per
 * id, and it forbids `:` in a custom id, so the day is written with dashes.
 */
export function gscSiteHealthJobId(
  projectGscPropertyId: number,
  now: Date | number = new Date(),
): string {
  const day = new Date(now).toISOString().slice(0, 10);
  return `gsc-site-health-${projectGscPropertyId}-${day}`;
}
