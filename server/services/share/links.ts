/**
 * The owner's side of share links (`share.manage`): list, create, revoke.
 */
import * as shareLinkRepo from "#server/repositories/project-share-link.repo";
import * as groupRepo from "#server/repositories/tracked-keyword-group.repo";
import * as keywordRepo from "#server/repositories/tracked-keyword.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  SHARE_AREAS,
  SHARE_ENDED_LIST_LIMIT,
  SHARE_OPEN_LINK_LIMIT,
} from "~~/shared/types/share";
import { newShareToken } from "./token";

import type { ShareLinkWithTarget } from "#server/repositories/project-share-link.repo";
import type {
  CreateShareLinkRequest,
  CreateShareLinkResponse,
  ShareArea,
  ShareLink,
  ShareLinkListResponse,
  ShareLinkStatus,
  ShareLocale,
  RevokeShareLinkResponse,
} from "~~/shared/types/share";

const DAY_MS = 24 * 60 * 60 * 1000;

export function shareLinkStatus(
  row: { revokedAt: Date | null; expiresAt: Date | null },
  now: Date,
): ShareLinkStatus {
  if (row.revokedAt) return "revoked";
  return row.expiresAt && row.expiresAt.getTime() <= now.getTime()
    ? "expired"
    : "active";
}

function toShareLink(row: ShareLinkWithTarget, now: Date): ShareLink {
  const { link } = row;
  return {
    cuid: link.cuid,
    view: link.view,
    areas: link.areas,
    targetLabel: row.keyword ?? row.groupName,
    targetId: row.keywordCuid ?? row.groupCuid,
    periodDays: link.periodDays,
    locale: link.locale,
    status: shareLinkStatus(link, now),
    createdAt: link.createdAt.toISOString(),
    expiresAt: link.expiresAt?.toISOString() ?? null,
    lastAccessedAt: link.lastAccessedAt?.toISOString() ?? null,
  };
}

/** Every open link, then those that ended last. */
export async function listShareLinks(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
): Promise<ShareLinkListResponse> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "share.manage",
  );
  const [open, ended] = await Promise.all([
    shareLinkRepo.listOpen(project.id, now),
    shareLinkRepo.listEnded(project.id, now, SHARE_ENDED_LIST_LIMIT),
  ]);
  return { links: [...open, ...ended].map((row) => toShareLink(row, now)) };
}

/** The areas of a new link in tab order; only a project link has any. */
function resolveAreas(input: CreateShareLinkRequest): ShareArea[] | null {
  if (input.view !== "project") {
    if (input.areas !== undefined) {
      throw new ServiceError(400, "This view takes no areas");
    }
    return null;
  }
  const areas = SHARE_AREAS.filter((area) => input.areas?.includes(area));
  /* A repeated or unknown entry makes the two lengths differ. */
  if (areas.length === 0 || areas.length !== input.areas?.length) {
    throw new ServiceError(400, "This view needs areas, each once");
  }
  return areas;
}

/** The numeric target ids of a new link; 404 for a target of another project. */
async function resolveTarget(
  projectId: number,
  input: CreateShareLinkRequest,
): Promise<{
  trackedKeywordId: number | null;
  trackedKeywordGroupId: number | null;
}> {
  if (input.view === "serp_overview" || input.view === "project") {
    if (input.targetId !== undefined) {
      throw new ServiceError(400, "This view takes no target");
    }
    return { trackedKeywordId: null, trackedKeywordGroupId: null };
  }
  if (!input.targetId) {
    throw new ServiceError(400, "This view needs a target");
  }
  if (input.view === "serp_keyword") {
    const keyword = await keywordRepo.findByProjectAndCuid(
      projectId,
      input.targetId,
    );
    if (!keyword) throw new ServiceError(404, "Tracked keyword not found");
    return { trackedKeywordId: keyword.id, trackedKeywordGroupId: null };
  }
  const group = await groupRepo.findByProjectAndCuid(projectId, input.targetId);
  if (!group) throw new ServiceError(404, "Tracked keyword group not found");
  return { trackedKeywordId: null, trackedKeywordGroupId: group.id };
}

function shareUrl(
  baseUrl: string | undefined,
  locale: ShareLocale,
  token: string,
): string {
  const base = (
    baseUrl ??
    process.env.BETTER_AUTH_URL ??
    "http://localhost:9999"
  ).replace(/\/+$/, "");
  return `${base}${locale === "en" ? "/en" : ""}/s/${token}`;
}

export async function createShareLink(
  userId: string,
  projectCuid: string,
  input: CreateShareLinkRequest,
  deps: { now?: Date; baseUrl?: string } = {},
): Promise<CreateShareLinkResponse> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "share.manage",
  );
  const now = deps.now ?? new Date();
  const areas = resolveAreas(input);
  const target = await resolveTarget(project.id, input);
  const { token, sha256 } = newShareToken();

  const result = await shareLinkRepo.insertUnderCap(
    {
      projectId: project.id,
      view: input.view,
      areas,
      ...target,
      periodDays: input.periodDays,
      locale: input.locale,
      tokenSha256: sha256,
      expiresAt:
        input.expiresInDays === null
          ? null
          : new Date(now.getTime() + input.expiresInDays * DAY_MS),
      createdBy: userId,
    },
    userId,
    SHARE_OPEN_LINK_LIMIT,
    now,
  );
  if (!result.inserted) {
    if (result.reason === "owner_changed") {
      throw new ServiceError(403, "Forbidden", {
        code: "forbidden_role",
        capability: "share.manage",
      });
    }
    throw new ServiceError(409, "Too many open share links", {
      code: "share_link_limit",
      limit: SHARE_OPEN_LINK_LIMIT,
    });
  }
  const stored = await shareLinkRepo.findByProjectAndCuid(
    project.id,
    result.row.cuid,
  );
  return {
    link: toShareLink(stored!, now),
    url: shareUrl(deps.baseUrl, input.locale, token),
  };
}

/** Revokes a link. Revoking a revoked one changes nothing. */
export async function revokeShareLink(
  userId: string,
  projectCuid: string,
  linkCuid: string,
  now: Date = new Date(),
): Promise<RevokeShareLinkResponse> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "share.manage",
  );
  await shareLinkRepo.revoke(project.id, linkCuid, now);
  const row = await shareLinkRepo.findByProjectAndCuid(project.id, linkCuid);
  if (!row) throw new ServiceError(404, "Share link not found");
  return { link: toShareLink(row, now) };
}
