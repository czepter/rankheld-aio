import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { suggestCompetitorDomains } from "#server/utils/tracked-competitors";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const suggestions = await suggestCompetitorDomains(project.id);
  return { suggestions };
});
