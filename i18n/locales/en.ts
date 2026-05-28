export default {
  nuxtSiteConfig: {
    name: "Nuxt 4 + Shadcn Boilerplate",
    description: "Nuxt 4 boilerplate with Shadcn.",
  },
  meta: {
    home: {
      title: "Home",
      description: "Home page description.",
    },
    about: {
      title: "About",
      description: "About page description.",
    },
  },
  error: {
    goHome: "Go back to home",
  },
  colorMode: {
    light: "Light",
    dark: "Dark",
    system: "System",
  },
  linkGroups: [
    {
      name: "General",
      links: ["Home", "About"],
    },
    {
      name: "Social Media",
    },
  ],
  auth: {
    fields: {
      name: "Name",
      email: "Email",
      password: "Password",
      newPassword: "New password",
      confirmPassword: "Confirm password",
      passwordHint: "At least 8 characters.",
    },
    placeholders: {
      name: "Your name",
      email: "Your email address",
      password: "Your password",
      newPassword: "Choose a strong password",
    },
    errors: {
      generic: "Something went wrong. Please try again.",
      signInFailed: "Sign-in failed",
      signUpFailed: "Sign-up failed",
      resetFailed: "Password reset failed",
    },
    userMenu: {
      account: "Account",
      admin: "Admin",
      signIn: "Sign in",
      signOut: "Sign out",
    },
    login: {
      title: "Sign in",
      description: "Sign in to your account",
      heading: "Welcome back",
      subheading: "Sign in to continue.",
      submit: "Sign in",
      forgot: "Forgot password?",
      noAccount: "Create account",
    },
    register: {
      title: "Create account",
      description: "Sign up for a new account",
      heading: "Create your account",
      subheading: "We'll send a verification email after sign-up.",
      submit: "Create account",
      verifySent:
        "We sent you a verification email. Click the link to activate your account.",
      checkInbox:
        "Check your inbox (and spam folder) for an email from us.",
      haveAccount: "Already have an account?",
      signIn: "Sign in",
    },
    verifyEmail: {
      title: "Verify email",
      description: "Confirm your email address",
      heading: "Verifying your email",
      subheading: "We're checking your link.",
      verifying: "Verifying…",
      success: "Email verified. Redirecting…",
      failure: "Verification failed",
      goLogin: "Back to sign in",
    },
    forgotPassword: {
      title: "Forgot password",
      description: "Reset your password",
      heading: "Forgot your password?",
      subheading:
        "Enter your email and we'll send you a reset link.",
      submit: "Send reset link",
      sent:
        "If an account exists for that email, a reset link is on its way.",
      backToLogin: "Back to sign in",
    },
    resetPassword: {
      title: "Reset password",
      description: "Choose a new password",
      heading: "Reset your password",
      subheading: "Choose a new password for your account.",
      submit: "Update password",
      success: "Password updated. You can now sign in.",
      missingToken: "Reset token is missing or invalid.",
    },
  },
  account: {
    title: "Account",
    description: "Manage your account",
    heading: "Account",
    signOut: "Sign out",
    saveChanges: "Save changes",
    profileSaved: "Profile saved",
    updateFailed: "Update failed",
    emailChangeSent:
      "We sent a confirmation link to the new address.",
    emailChangeFailed: "Email change failed",
    passwordChanged: "Password changed",
    passwordChangeFailed: "Password change failed",
    profile: {
      heading: "Profile",
      subheading: "Update your name.",
    },
    email: {
      heading: "Email address",
      subheading:
        "You'll need to confirm the change at the new address.",
      newEmail: "New email",
      submit: "Send confirmation",
    },
    password: {
      heading: "Password",
      subheading:
        "Changing your password signs out all other sessions.",
      current: "Current password",
      submit: "Update password",
    },
  },
  admin: {
    nav: {
      heading: "Admin",
      dashboard: "Dashboard",
      users: "Users",
      settings: "Settings",
    },
    dashboard: {
      title: "Admin dashboard",
      description: "Admin overview",
      heading: "Dashboard",
      subheading: "Quick overview of your application.",
    },
    stats: {
      totalUsers: "Total users",
      verifiedUsers: "Verified users",
      signupsToday: "Signups today",
    },
    users: {
      title: "Users",
      description: "Manage application users",
      heading: "Users",
      subheading: "Search, view, and manage users.",
      searchPlaceholder: "Search name or email",
      cols: {
        name: "Name",
        email: "Email",
        role: "Role",
        verified: "Verified",
        status: "Status",
        created: "Created",
      },
      banned: "Banned",
      active: "Active",
      empty: "No users match this filter.",
      pageOf: "Page {page} of {totalPages} · {total} total",
    },
    user: {
      title: "User",
      description: "Edit user",
      saved: "User saved",
      saveFailed: "Save failed",
      banned: "User banned",
      unbanned: "User unbanned",
      banFailed: "Ban failed",
      deleted: "User deleted",
      deleteFailed: "Delete failed",
      confirmDelete:
        "Delete this user permanently? This cannot be undone.",
      save: "Save",
      profile: {
        heading: "Profile",
        subheading: "Edit user profile and role.",
      },
      danger: {
        heading: "Dangerous actions",
        subheading: "Be careful — these actions are immediate.",
      },
      banLabel: "Ban user",
      banHelp: "Banned users cannot sign in or create new sessions.",
      ban: "Ban",
      unbanLabel: "Unban user",
      unbanHelp: "Allow this user to sign in again.",
      unban: "Unban",
      deleteLabel: "Delete user",
      deleteHelp: "Permanently removes the user, sessions, and accounts.",
      delete: "Delete",
    },
    settings: {
      title: "Settings",
      description: "Application settings",
      heading: "Settings",
      subheading: "App-wide configuration.",
      placeholder: {
        heading: "Coming soon",
        body: "Add your application settings here.",
      },
    },
  },
};
