import { revalidatePath } from 'next/cache'

// Route-handler invalidation takes effect on the next visit. SWR also refreshes
// on focus and reconnect in the existing application hooks.
export function refreshPlanningViews() {
  for (const path of ['/', '/today', '/planning', '/routines', '/projects', '/calendar', '/cognitive']) {
    try { revalidatePath(path) } catch { /* A committed change must not be retried for a cache failure. */ }
  }
}
