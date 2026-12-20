import * as keywordTagRepo from "#server/repositories/keyword-tag.repo";
import type { KeywordTagRow } from "#server/repositories/keyword-tag.repo";
import * as savedKeywordRepo from "#server/repositories/saved-keyword.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import type {
  KeywordTagDto,
  KeywordTagUsageDto,
  TagInput,
} from "~~/shared/types/saved-keywords";
import {
  hasUnsafeText,
  isValidId,
  MAX_TAG_NAME_LENGTH,
  MAX_TAGS_PER_PROJECT,
  TAG_COLOR_COUNT,
} from "~~/shared/utils/saved-keywords";

/**
 * The project's one tag set (RANKH-47), shared by tracked and saved keywords.
 * Name 1 to 64 characters, unique ignoring case, eight colours, at most 200
 * tags per project. Renaming or recolouring keeps every link.
 */

export function toTagDto(row: KeywordTagRow): KeywordTagDto {
  return { id: row.id, name: row.name, color: row.color };
}

function normalizedTagName(name: string): string {
  return name.trim().toLowerCase();
}

function validName(input: string): string {
  const name = input.trim();
  if (name === "" || name.length > MAX_TAG_NAME_LENGTH || hasUnsafeText(name)) {
    throw new ServiceError(
      400,
      `A tag name has 1 to ${MAX_TAG_NAME_LENGTH} characters, without control characters`,
      { code: "invalid_tag_name" },
    );
  }
  return name;
}

function validColor(color: number): number {
  if (!Number.isInteger(color) || color < 1 || color > TAG_COLOR_COUNT) {
    throw new ServiceError(400, `The colour is 1 to ${TAG_COLOR_COUNT}`, {
      code: "invalid_tag_color",
    });
  }
  return color;
}

/** Colours cycle, so a run of new tags does not come out in one colour. */
function nextColor(existingCount: number): number {
  return (existingCount % TAG_COLOR_COUNT) + 1;
}

export async function listTags(
  actor: Actor,
  projectCuid: string,
): Promise<KeywordTagUsageDto[]> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const [tags, saved, tracked] = await Promise.all([
    keywordTagRepo.listByProject(project.id),
    keywordTagRepo.savedUsageByTag(project.id),
    keywordTagRepo.trackedUsageByTag(project.id),
  ]);
  return tags.map((tag) => ({
    ...toTagDto(tag),
    savedCount: saved.get(tag.id) ?? 0,
    trackedCount: tracked.get(tag.id) ?? 0,
  }));
}

function tagLimitError(): ServiceError {
  return new ServiceError(
    422,
    `A project has at most ${MAX_TAGS_PER_PROJECT} tags`,
    { code: "tag_limit" },
  );
}

export async function createTag(
  actor: Actor,
  projectCuid: string,
  input: { name: string; color?: number },
): Promise<KeywordTagDto> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const name = validName(input.name);
  const color = input.color === undefined ? null : validColor(input.color);
  // The project lock makes the count and the insert one step: parallel
  // requests cannot pass the limit together.
  return inTransaction(async () => {
    await savedKeywordRepo.lockProject(project.id);
    const count = await keywordTagRepo.countByProject(project.id);
    if (count >= MAX_TAGS_PER_PROJECT) throw tagLimitError();
    const [created] = await keywordTagRepo.insertMany([
      {
        projectId: project.id,
        name,
        normalizedName: normalizedTagName(name),
        color: color ?? nextColor(count),
      },
    ]);
    if (!created) {
      throw new ServiceError(409, "A tag with this name exists", {
        code: "tag_exists",
      });
    }
    return toTagDto(created);
  });
}

export async function updateTag(
  actor: Actor,
  projectCuid: string,
  tagId: number,
  patch: { name?: string; color?: number },
): Promise<KeywordTagDto> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  if (!isValidId(tagId)) throw new ServiceError(404, "Tag not found");
  return inTransaction(async () => {
    await savedKeywordRepo.lockProject(project.id);
    const existing = await keywordTagRepo.findById(project.id, tagId);
    if (!existing) throw new ServiceError(404, "Tag not found");
    const set: { name?: string; normalizedName?: string; color?: number } = {};
    if (patch.name !== undefined) {
      const name = validName(patch.name);
      const normalizedName = normalizedTagName(name);
      if (normalizedName !== existing.normalizedName) {
        const [clash] = await keywordTagRepo.findByNormalizedNames(project.id, [
          normalizedName,
        ]);
        if (clash) {
          throw new ServiceError(409, "A tag with this name exists", {
            code: "tag_exists",
          });
        }
      }
      set.name = name;
      set.normalizedName = normalizedName;
    }
    if (patch.color !== undefined) set.color = validColor(patch.color);
    const updated = await keywordTagRepo.update(project.id, tagId, set);
    if (!updated) throw new ServiceError(404, "Tag not found");
    return toTagDto(updated);
  });
}

/**
 * Deletes a tag. A tag in use answers 409 with the usage counts and is deleted
 * only with `force`, after the user confirmed the text that names both counts.
 */
export async function deleteTag(
  actor: Actor,
  projectCuid: string,
  tagId: number,
  options: { force?: boolean } = {},
): Promise<{ removedFrom: { saved: number; tracked: number } }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  if (!isValidId(tagId)) throw new ServiceError(404, "Tag not found");
  const tag = await keywordTagRepo.findById(project.id, tagId);
  if (!tag) throw new ServiceError(404, "Tag not found");
  const [saved, tracked] = await Promise.all([
    keywordTagRepo.savedUsageByTag(project.id),
    keywordTagRepo.trackedUsageByTag(project.id),
  ]);
  const usage = {
    saved: saved.get(tagId) ?? 0,
    tracked: tracked.get(tagId) ?? 0,
  };
  if (usage.saved + usage.tracked > 0 && !options.force) {
    throw new ServiceError(409, "The tag is in use", {
      code: "tag_in_use",
      savedCount: usage.saved,
      trackedCount: usage.tracked,
    });
  }
  await keywordTagRepo.remove(project.id, tagId);
  return { removedFrom: usage };
}

export type TagPlan = {
  /** Tags that exist, in request order. */
  existing: KeywordTagRow[];
  /** Names that do not exist yet; saving creates them. */
  toCreate: string[];
};

/**
 * Reads a list of tag ids and names against the project's tags, without
 * writing. An id of another project, or an unknown id, is a 400. Names are
 * matched ignoring case; a name that exists is the existing tag.
 */
export async function planTags(
  projectId: number,
  inputs: readonly TagInput[],
): Promise<TagPlan> {
  const ids = [
    ...new Set(inputs.filter((i): i is number => typeof i === "number")),
  ];
  if (ids.some((id) => !isValidId(id))) {
    throw new ServiceError(400, "Unknown tag", { code: "unknown_tag" });
  }
  const names = new Map<string, string>();
  for (const input of inputs) {
    if (typeof input !== "string") continue;
    const name = validName(input);
    const normalized = normalizedTagName(name);
    if (!names.has(normalized)) names.set(normalized, name);
  }
  const [byId, byName] = await Promise.all([
    keywordTagRepo.findByIds(projectId, ids),
    keywordTagRepo.findByNormalizedNames(projectId, [...names.keys()]),
  ]);
  if (byId.length !== ids.length) {
    throw new ServiceError(400, "Unknown tag", { code: "unknown_tag" });
  }
  const existingByName = new Map(
    byName.map((tag) => [tag.normalizedName, tag]),
  );
  const seen = new Set<number>();
  const existing: KeywordTagRow[] = [];
  const toCreate: string[] = [];
  const add = (tag: KeywordTagRow) => {
    if (seen.has(tag.id)) return;
    seen.add(tag.id);
    existing.push(tag);
  };
  byId.forEach(add);
  for (const [normalized, name] of names) {
    const tag = existingByName.get(normalized);
    if (tag) add(tag);
    else toCreate.push(name);
  }
  return { existing, toCreate };
}

/**
 * The tags of a request, created where missing: ids of the project's tags and
 * names. Runs inside the caller's transaction. A name over the project's tag
 * limit is a 422 and nothing is created.
 */
export async function ensureTags(
  projectId: number,
  inputs: readonly TagInput[],
): Promise<KeywordTagRow[]> {
  const plan = await planTags(projectId, inputs);
  if (plan.toCreate.length === 0) return plan.existing;
  const count = await keywordTagRepo.countByProject(projectId);
  if (count + plan.toCreate.length > MAX_TAGS_PER_PROJECT)
    throw tagLimitError();
  const created = await keywordTagRepo.insertMany(
    plan.toCreate.map((name, index) => ({
      projectId,
      name,
      normalizedName: normalizedTagName(name),
      color: nextColor(count + index),
    })),
  );
  // A tag a parallel request created first is read back by name.
  const missing = plan.toCreate.filter(
    (name) =>
      !created.some((tag) => tag.normalizedName === normalizedTagName(name)),
  );
  const raced = await keywordTagRepo.findByNormalizedNames(
    projectId,
    missing.map(normalizedTagName),
  );
  return [...plan.existing, ...created, ...raced];
}
