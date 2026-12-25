<script setup lang="ts">
/* Whether a new account needs an invitation. */
const { t } = useI18n();
</script>

<template>
  <AdminSettingSwitch
    setting-key="registration.inviteOnly"
    :label="t('admin.invitations.setting')"
  />
</template>
