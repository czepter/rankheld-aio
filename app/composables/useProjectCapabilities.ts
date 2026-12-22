import type { MaybeRefOrGetter } from "vue";
import { computed, toValue } from "vue";

import { useProjectList } from "~/composables/useProjectData";
import {
  roleHasCapability,
  type Capability,
  type ProjectRole,
} from "~~/shared/utils/project-capabilities";

/**
 * What the signed-in person may do in a property, for the interface only. The
 * server enforces every capability itself; this decides what is drawn locked.
 *
 * The role comes with the project list, and only while `teams.enabled` is on.
 * Without one (switched off, or not loaded) everything is allowed here, so the
 * interface is drawn as if project members did not exist.
 *
 * Without `projectId` the property of the current route is meant.
 */
export function useProjectCapabilities(
  projectId?: MaybeRefOrGetter<string | undefined>,
) {
  const route = useRoute();
  const list = useProjectList();
  const { data } = list;

  const project = computed(() => {
    const id =
      toValue(projectId) ?? (route.params.project as string | undefined);
    return data.value?.projects.find((item) => item.id === id) ?? null;
  });
  const role = computed<ProjectRole | null>(() => project.value?.role ?? null);

  return {
    role,
    /** Await before deciding about a request that must not be sent. */
    ready: list,
    /** True for the property of a shared team, whatever the caller's role. */
    teamsEnabled: computed(() => role.value !== null),
    ownerName: computed(() => project.value?.ownerName ?? null),
    projectName: computed(() => project.value?.name ?? null),
    can: (capability: Capability) =>
      role.value === null || roleHasCapability(role.value, capability),
  };
}
