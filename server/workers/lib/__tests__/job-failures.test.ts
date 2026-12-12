import { UnrecoverableError } from "bullmq";
import { describe, expect, it } from "vitest";

import { UrlValidationError } from "#server/infra/outbound/url-policy";
import { ServiceError } from "#server/services/errors";
import { ProviderError } from "#server/services/provider/errors";

import {
  isPermanentUrlValidationFailure,
  missingRow,
  toJobError,
} from "../job-failures";

describe("missingRow", () => {
  it("dead-letters, and keeps the message verbatim", () => {
    const error = missingRow("Project 5 not found");
    expect(error).toBeInstanceOf(UnrecoverableError);
    // The characterization suites assert on this text; only the retry
    // behaviour was meant to change.
    expect(error.message).toBe("Project 5 not found");
    expect(error).toBeInstanceOf(Error);
  });
});

describe("isPermanentUrlValidationFailure", () => {
  it("treats a URL that can never be fetched as permanent", () => {
    for (const code of [
      "INVALID_URL",
      "INVALID_SCHEME",
      "NO_HOSTNAME",
      "PRIVATE_IP_DETECTED",
      "CREDENTIALS_IN_URL",
      "PORT_NOT_ALLOWED",
    ]) {
      expect(
        isPermanentUrlValidationFailure(new UrlValidationError("x", code)),
      ).toBe(true);
    }
  });

  it("leaves the network-shaped failures retryable", () => {
    // This is the half that matters. A resolver that was briefly unreachable,
    // a host that is not in DNS *yet*, a redirect loop that a site fixes — all
    // of these can come good, and dead-lettering them would silently drop
    // work that a retry would have completed.
    for (const code of [
      "HOSTNAME_NOT_FOUND",
      "DNS_LOOKUP_ERROR",
      "SOCKET_VERIFICATION_FAILED",
      "TOO_MANY_REDIRECTS",
    ]) {
      expect(
        isPermanentUrlValidationFailure(new UrlValidationError("x", code)),
      ).toBe(false);
    }
  });

  it("does not fire on an unrelated error that happens to carry a code", () => {
    const impostor = Object.assign(new Error("nope"), {
      code: "PRIVATE_IP_DETECTED",
    });
    expect(isPermanentUrlValidationFailure(impostor)).toBe(false);
  });
});

describe("toJobError", () => {
  it("converts a permanently invalid URL, keeping the code in the message", () => {
    const result = toJobError(
      new UrlValidationError(
        "Resolved IP 169.254.169.254 is in a private or reserved range",
        "PRIVATE_IP_DETECTED",
      ),
    );
    expect(result).toBeInstanceOf(UnrecoverableError);
    expect((result as Error).message).toContain("PRIVATE_IP_DETECTED");
  });

  it("leaves a transient URL failure alone so BullMQ still retries", () => {
    const original = new UrlValidationError(
      "DNS lookup failed",
      "DNS_LOOKUP_ERROR",
    );
    expect(toJobError(original)).toBe(original);
  });

  it("converts a 4xx ServiceError — the input is wrong, retrying will not fix it", () => {
    const result = toJobError(new ServiceError(404, "Project 5 not found"));
    expect(result).toBeInstanceOf(UnrecoverableError);
    expect((result as Error).message).toBe("Project 5 not found");
  });

  it("leaves a 5xx ServiceError retryable — something broke, not the input", () => {
    const original = new ServiceError(500, "connection terminated");
    expect(toJobError(original)).toBe(original);
  });

  it("passes an already-classified UnrecoverableError through unwrapped", () => {
    const original = missingRow("Page 1 not found");
    expect(toJobError(original)).toBe(original);
  });

  it("passes anything else through untouched", () => {
    const original = new Error("ECONNRESET");
    expect(toJobError(original)).toBe(original);
    expect(toJobError("a string")).toBe("a string");
  });
});

describe("toJobError — provider calls that may have been billed", () => {
  it("never retries a timeout or a lost connection: the retry would pay twice", () => {
    const timeout = new ProviderError("provider_timeout", "slow", null, true);
    expect(toJobError(timeout)).toBeInstanceOf(UnrecoverableError);
    const lost = new ProviderError("provider_failed", "reset", null, true);
    expect(toJobError(lost)).toBeInstanceOf(UnrecoverableError);
  });

  it("keeps the retries for a rate limit: the same job succeeds after the backoff", () => {
    const limited = new ProviderError("provider_rate_limited", "429", 429);
    expect(toJobError(limited)).toBe(limited);
  });

  it("keeps the retries for a provider failure that cannot have been billed", () => {
    const refused = new ProviderError(
      "provider_failed",
      "refused",
      null,
      false,
    );
    expect(toJobError(refused)).toBe(refused);
  });
});
