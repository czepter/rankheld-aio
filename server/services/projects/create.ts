import { createId } from "@paralleldrive/cuid2";

import * as projectRepo from "#server/repositories/project.repo";
import { getAccountTrackingSettings } from "#server/services/account/tracking-settings";
import { ServiceError } from "#server/services/errors";

/**
 * Service layer for server/api/projects/index.post.ts (sub-project 5,
 * workers-onto-service-layer). Moved verbatim, including
 * `normalizeRootUrl`'s protocol-defaulting/path-stripping and the
 * name-from-hostname fallback. A single `insertProject` call — there was no
 * multi-row write sequence to preserve order for.
 */

function normalizeRootUrl(value: string): string {
  const trimmed = value.trim();
  const withProtocol = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  const url = new URL(withProtocol);
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

export const PROJECT_NAME_MAX = 120;

export type CreateProjectInput = {
  name?: string;
  rootUrl?: string;
  url?: string;
};

export type CreatedProject = {
  id: string;
  name: string;
  domain: string;
};

export async function createProject(
  userId: string,
  input: CreateProjectInput,
): Promise<{ project: CreatedProject }> {
  const inputUrl = input.rootUrl ?? input.url;
  if (!inputUrl) {
    throw new ServiceError(400, "rootUrl is required");
  }

  let rootUrl: string;
  try {
    rootUrl = normalizeRootUrl(inputUrl);
  } catch {
    throw new ServiceError(400, "Invalid rootUrl");
  }

  if (input.name !== undefined && typeof input.name !== "string") {
    throw new ServiceError(400, "Invalid project name");
  }
  const trimmedName = input.name?.trim() ?? "";
  if (trimmedName.length > PROJECT_NAME_MAX) {
    throw new ServiceError(
      400,
      `Project name must be at most ${PROJECT_NAME_MAX} characters`,
    );
  }
  const name =
    trimmedName || new URL(rootUrl).hostname.slice(0, PROJECT_NAME_MAX);

  // New projects start with the account's preferred SERP location and
  // language, when it has set them.
  const { defaults } = await getAccountTrackingSettings(userId);

  const rows = await projectRepo.insertProject({
    cuid: createId(),
    userId,
    name,
    rootUrl,
    defaultSerpLocationCode: defaults.locationCode,
    defaultSerpLanguageCode: defaults.languageCode,
  });

  const project = rows[0];
  if (!project) {
    throw new ServiceError(500, "Failed to create project");
  }

  return {
    project: {
      id: project.cuid,
      name: project.name,
      domain: project.rootUrl,
    },
  };
}
