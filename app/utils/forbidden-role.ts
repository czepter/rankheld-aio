import { lockedReasonKey } from "~/utils/locked-reason";
import {
  CAPABILITIES,
  type Capability,
} from "~~/shared/utils/project-capabilities";

/** The capability a refused answer names, or null for any other answer. */
export function forbiddenCapability(
  status: number,
  body: unknown,
): Capability | null {
  if (status !== 403) return null;
  const data = (body as { data?: { code?: unknown; capability?: unknown } })
    ?.data;
  if (data?.code !== "forbidden_role") return null;
  return CAPABILITIES.find((item) => item === data.capability) ?? null;
}

/** The sentence a person reads when the server refused for their role. */
export function forbiddenMessage(
  t: (key: string) => string,
  capability: Capability,
): string {
  return `${t("access.refused")} ${t(lockedReasonKey(capability))}`;
}

/**
 * `fetch` that also reports an answer refusing for a role. The answer itself
 * passes through untouched, for whoever asked.
 */
export function watchRoleRefusals(
  fetcher: typeof globalThis.fetch,
  onRefused: (capability: Capability) => void,
): typeof globalThis.fetch {
  return async (...args) => {
    const response = await fetcher(...args);
    if (response.status === 403) {
      void response
        .clone()
        .json()
        .then((body) => {
          const capability = forbiddenCapability(response.status, body);
          if (capability) onRefused(capability);
        })
        /* A 403 without a JSON body is not ours. */
        .catch(() => {});
    }
    return response;
  };
}
