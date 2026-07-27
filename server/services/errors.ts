/**
 * Transport-agnostic error thrown by services. Adapters translate it:
 * a Nitro endpoint into createError({ statusCode }), an MCP handler into an
 * Error carrying statusCode. Services cannot throw createError directly
 * because MCP is not HTTP.
 */
export class ServiceError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}
