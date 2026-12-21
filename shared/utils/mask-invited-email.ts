const MASK = "***";

/** `p***@example.com`: enough for a person to see which address was meant. */
export function maskInvitedEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return MASK;
  return `${email.slice(0, 1)}${MASK}${email.slice(at)}`;
}
