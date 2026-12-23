/*
 * What the members page of a property and the team page do with a row: change a
 * role, send an invitation again, withdraw one. `base` is the API of the
 * property or the team.
 */
import { nextTick, ref, type Ref } from "vue";

import { apiError } from "~/utils/analytics-ui";
import type { Member, OpenInvitation } from "~/utils/members";
import type { MemberRole } from "~~/shared/utils/project-capabilities";

export type InviteResult = {
  email: string;
  link: string;
  mail: "sent" | "failed";
  expiresAt: string;
};

export function useMemberActions(options: {
  base: string;
  /** Read the member list again. */
  refreshMembers: () => Promise<unknown>;
  /** Read the member list and the invitations again. */
  refresh: () => Promise<unknown>;
  /** Takes the focus when the row it was on is gone. */
  heading: Ref<HTMLElement | null>;
}) {
  const { base, refreshMembers, refresh, heading } = options;
  const { t, locale } = useI18n();
  const { $toast } = useNuxtApp();

  /* A control that is disabled while its request runs, or a row that is gone,
     leaves the focus on the page. Back to where the person was, unless they
     have moved on meanwhile. */
  async function keepFocus(selector: string, value: string) {
    await nextTick();
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const target = document.querySelector<HTMLElement>(
      `[${selector}="${CSS.escape(value)}"]`,
    );
    (target ?? heading.value)?.focus();
  }

  /* Role */
  const savingCuid = ref<string | null>(null);

  async function patchRole(member: Member, next: MemberRole) {
    savingCuid.value = member.cuid;
    try {
      await $fetch(`${base}/members/${encodeURIComponent(member.cuid!)}`, {
        method: "PATCH",
        body: { role: next },
      });
      return true;
    } catch {
      $toast.error(t("members.toast.failed"));
      return false;
    } finally {
      await refreshMembers();
      savingCuid.value = null;
      await keepFocus("data-member-role", member.cuid!);
    }
  }

  async function changeRole(member: Member, next: MemberRole) {
    /* Where a team gives more than the row says, the row is what changes. */
    const previous = (member.directRole ?? member.role) as MemberRole;
    if (next === previous) return;
    if (!(await patchRole(member, next))) return;
    $toast.success(t("members.toast.role"), {
      action: {
        label: t("members.toast.undo"),
        onClick: () => void patchRole(member, previous),
      },
    });
  }

  /* Invite and resend */
  const inviteOpen = ref(false);
  const inviteResult = ref<InviteResult | null>(null);
  const busyCuid = ref<string | null>(null);

  function openInvite() {
    inviteResult.value = null;
    inviteOpen.value = true;
  }

  async function resend(invitation: OpenInvitation) {
    busyCuid.value = invitation.cuid;
    /* The mail did not go out, so the link has to be passed on by hand. */
    let byHand: InviteResult | null = null;
    try {
      const answer = await $fetch<{
        invitation: { expiresAt: string };
        link: string;
        mail: "sent" | "failed";
      }>(`${base}/invitations`, {
        method: "POST",
        body: {
          email: invitation.email,
          role: invitation.role,
          locale: locale.value === "en" ? "en" : "de",
        },
      });
      if (answer.mail === "sent") {
        $toast.success(t("members.toast.resent"));
      } else {
        byHand = {
          email: invitation.email,
          link: answer.link,
          mail: answer.mail,
          expiresAt: answer.invitation.expiresAt,
        };
      }
    } catch (failure) {
      const { code, data } = apiError(failure);
      $toast.error(
        code === "invitation_limit"
          ? t("members.dialog.limit", { limit: Number(data.limit) })
          : code === "already_member"
            ? t("members.dialog.alreadyMember", { email: invitation.email })
            : t("members.dialog.failed"),
      );
    } finally {
      await refresh();
      busyCuid.value = null;
    }
    await keepFocus("data-invitation-resend", invitation.email);
    /* Opened last: the dialog hands the focus back to where it was. */
    if (byHand) {
      inviteResult.value = byHand;
      inviteOpen.value = true;
    }
  }

  async function withdraw(invitation: OpenInvitation) {
    busyCuid.value = invitation.cuid;
    try {
      await $fetch(
        `${base}/invitations/${encodeURIComponent(invitation.cuid)}`,
        { method: "DELETE" },
      );
      $toast.success(t("members.toast.withdrawn"));
    } catch (failure) {
      $toast.error(
        t(
          apiError(failure).code === "invitation_used"
            ? "members.toast.used"
            : "members.toast.failed",
        ),
      );
    } finally {
      await refresh();
      busyCuid.value = null;
      /* A withdrawn row is gone, which leaves the heading. */
      await keepFocus("data-invitation-resend", invitation.email);
    }
  }

  return {
    savingCuid,
    changeRole,
    busyCuid,
    resend,
    withdraw,
    inviteOpen,
    inviteResult,
    openInvite,
  };
}
