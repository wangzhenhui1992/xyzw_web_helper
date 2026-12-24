// Tests that start an action immediately use the same snapshot fields that
// the UI captures when opening its confirmation. Retain the returned value
// across any simulated concurrent changes.
export function currentRole(scheduler, id) {
  const role = scheduler.status().roles.find((r) => r.id === id);
  return { id, gameId: role?.gameId, revision: role?.revision };
}
