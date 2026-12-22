import {
  roleHasCapability,
  type Capability,
} from "~~/shared/utils/project-capabilities";

/**
 * The i18n key of the sentence saying who may do something, read off the role
 * table so it cannot promise what the server refuses.
 */
export function lockedReasonKey(capability: Capability): string {
  if (!roleHasCapability("editor", capability)) return "access.lockedOwner";
  return capability === "project.spend"
    ? "access.lockedSpend"
    : "access.lockedEditor";
}
