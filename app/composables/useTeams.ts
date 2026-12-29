import type { NuxtApp } from "#app";
import {
  detectSecureCookie,
  shouldUseSecureCookie,
} from "~/composables/useSecureCookie";
import { useSessionCheck } from "~/composables/useSessionCheck";
import { apiError } from "~/utils/analytics-ui";
import {
  chosenTeam,
  withChoice,
  type Team,
  type TeamChoices,
} from "~/utils/teams";

export { shouldUseSecureCookie };

export const TEAMS_DATA_KEY = "teams";
const CHOICE_COOKIE = "rankheld_team";

type TeamList = {
  /** False while `teams.enabled` is off: nothing of teams is drawn then. */
  enabled: boolean;
  userId: string | null;
  teams: Team[];
};

const off = (): TeamList => ({ enabled: false, userId: null, teams: [] });

/**
 * The team last chosen, per person. A cookie, so the server already draws the
 * filtered list.
 */
export function useTeamChoice() {
  const cookie = useCookie<TeamChoices | null>(CHOICE_COOKIE, {
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    path: "/",
    secure: detectSecureCookie(),
  });
  /* One state for the app: two `useCookie` refs do not follow each other. */
  const choices = useState<TeamChoices>(
    CHOICE_COOKIE,
    () => cookie.value ?? {},
  );

  return {
    choices,
    choose(userId: string, teamCuid: string | null) {
      choices.value = withChoice(choices.value, userId, teamCuid);
      cookie.value = choices.value;
    },
  };
}

/**
 * The teams the signed-in person owns or is in, and the one chosen as the
 * filter of the property list.
 */
export function useTeams() {
  const headers = import.meta.server
    ? (useRequestHeaders(["cookie"]) as Record<string, string>)
    : undefined;

  const loadSession = useSessionCheck();

  const request = useAsyncData(
    TEAMS_DATA_KEY,
    async (): Promise<TeamList> => {
      let teams: Team[];
      try {
        ({ teams } = await $fetch<{ teams: Team[] }>("/api/teams", {
          headers,
        }));
      } catch (failure) {
        /* The switch is off: the route answers like one that was never built. */
        if (apiError(failure).status === 404) return off();
        throw failure;
      }
      const data = await loadSession();
      return { enabled: true, userId: data?.user.id ?? null, teams };
    },
    {
      default: off,
      dedupe: "defer" as const,
      ...(import.meta.server && {
        getCachedData: (key: string, nuxtApp: NuxtApp) =>
          nuxtApp.payload.data[key] as TeamList | undefined,
      }),
    },
  );
  const { choices, choose } = useTeamChoice();

  const list = computed(() => request.data.value ?? off());
  const teams = computed(() => list.value.teams);
  const selected = computed(() =>
    chosenTeam(teams.value, choices.value, list.value.userId),
  );

  return {
    /** Await before deciding about what depends on it. */
    ready: request,
    status: request.status,
    refresh: () => request.refresh(),
    enabled: computed(() => list.value.enabled),
    teams,
    selected,
    select(teamCuid: string | null) {
      if (list.value.userId) choose(list.value.userId, teamCuid);
    },
  };
}
