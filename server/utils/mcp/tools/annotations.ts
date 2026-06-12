import type { McpRequestAuth } from "../auth";

export async function rankheldGetAnnotationTimeline(
  _input: Record<string, unknown>,
  _auth: McpRequestAuth,
) {
  return { annotations: [], nextCursor: null };
}

export async function rankheldGetMeasureBoard(
  _input: Record<string, unknown>,
  _auth: McpRequestAuth,
) {
  return { measures: [] };
}
