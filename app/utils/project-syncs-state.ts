export function shouldShowConnectAction(
  pending: boolean,
  property: unknown | null,
) {
  return !pending && property === null;
}

export function shouldShowReconnectAction(
  pending: boolean,
  property: unknown | null,
) {
  return !pending && property !== null;
}

export function canStartSync(pending: boolean, property: unknown | null) {
  return !pending && property !== null;
}

export function shouldShowDisconnectedPropertyState(
  pending: boolean,
  property: unknown | null,
) {
  return !pending && property === null;
}
