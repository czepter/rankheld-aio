import { ServiceError } from "#server/services/errors";

/**
 * A 503 whose `data` is public: the client tells "queue full, try again in
 * five minutes" from "queue unavailable" and from an internal failure. The
 * HTTP adapter forwards `data` although it is a 5xx (`handleServiceError`).
 */
export class ComparisonUnavailableError extends ServiceError {
  constructor(
    message: string,
    readonly publicData: { code: string; retryAfterSeconds?: number },
  ) {
    super(503, message, publicData);
    this.name = "ComparisonUnavailableError";
  }
}
