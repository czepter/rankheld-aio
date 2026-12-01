/**
 * What the sync settings may claim about the property. While the overview is
 * loading or after it failed, `property` is null only because nothing is
 * known, so neither "not connected" nor "connect" is offered.
 */
export function shouldShowConnectAction(
  pending: boolean,
  property: unknown | null,
  failed = false,
) {
  return !pending && !failed && property === null;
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
  failed = false,
) {
  return !pending && !failed && property === null;
}
