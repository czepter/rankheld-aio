export type AccountInvitationStatus = "open" | "used" | "expired" | "revoked";

export type AccountInvitation = {
  cuid: string;
  note: string;
  weeklyMeasurements: number;
  monthlySpendUsd: number;
  /** Null: the instance value (invitations from before the depth). */
  serpDepth: number | null;
  status: AccountInvitationStatus;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
  /** Null while unused, and again after that account was deleted. */
  account: { id: string; name: string; email: string } | null;
};

export type AccountInvitationListResponse = {
  invitations: AccountInvitation[];
};

/** The only answer that carries the link. */
export type CreateAccountInvitationResponse = {
  invitation: AccountInvitation;
  url: string;
};

export type CreateAccountInvitationRequest = {
  note: string;
  weeklyMeasurements?: number;
  monthlySpendUsd?: number;
  serpDepth?: number;
};
