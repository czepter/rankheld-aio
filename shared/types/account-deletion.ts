/** What the admin account-deletion endpoints answer (RANKH-109). */

export type AccountDeletionStatus = "pending" | "running" | "failed" | "done";

export type AccountDeletionStep =
  | "revoke_google"
  | "delete_projects"
  | "delete_keyword_units"
  | "delete_account";

export type AccountDeletionImpact = {
  projects: number;
  keywords: number;
  connections: {
    searchConsole: number;
    analytics: number;
    bing: number;
    analyticsTokens: number;
  };
  memberships: number;
  apiKeys: number;
};

export type AccountDeletionDto = {
  status: AccountDeletionStatus;
  step: AccountDeletionStep | null;
  projectsTotal: number | null;
  projectsDeleted: number;
  googleRevoked: number;
  googleRevokeFailed: number;
  lastError: string | null;
  requestedAt: number;
  finishedAt: number | null;
};

/** GET /api/admin/users/[id]/deletion */
export type AccountDeletionState = {
  impact: AccountDeletionImpact | null;
  deletion: AccountDeletionDto | null;
};
