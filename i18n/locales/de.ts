export default {
  nuxtSiteConfig: {
    name: "Nuxt 4 + Shadcn Boilerplate",
    description: "Nuxt 4 Boilerplate mit Shadcn.",
  },
  meta: {
    home: {
      title: "Startseite",
      description: "Beschreibung der Startseite.",
    },
    about: {
      title: "Über uns",
      description: "Beschreibung der Über-uns-Seite.",
    },
  },
  error: {
    goHome: "Zurück zur Startseite",
  },
  colorMode: {
    light: "Hell",
    dark: "Dunkel",
    system: "System",
  },
  linkGroups: [
    {
      name: "Allgemein",
      links: ["Startseite", "Über uns"],
    },
    {
      name: "Soziale Medien",
    },
  ],
  auth: {
    fields: {
      name: "Name",
      email: "E-Mail",
      password: "Passwort",
      newPassword: "Neues Passwort",
      confirmPassword: "Passwort bestätigen",
      passwordHint: "Mindestens 8 Zeichen.",
    },
    placeholders: {
      name: "Dein Name",
      email: "Deine E-Mail-Adresse",
      password: "Dein Passwort",
      newPassword: "Wähle ein starkes Passwort",
    },
    errors: {
      generic: "Etwas ist schiefgelaufen. Bitte versuche es erneut.",
      signInFailed: "Anmeldung fehlgeschlagen",
      signUpFailed: "Registrierung fehlgeschlagen",
      resetFailed: "Passwort zurücksetzen fehlgeschlagen",
    },
    userMenu: {
      account: "Konto",
      admin: "Admin",
      signIn: "Anmelden",
      signOut: "Abmelden",
    },
    login: {
      title: "Anmelden",
      description: "In dein Konto anmelden",
      heading: "Willkommen zurück",
      subheading: "Melde dich an, um fortzufahren.",
      submit: "Anmelden",
      forgot: "Passwort vergessen?",
      noAccount: "Konto erstellen",
    },
    register: {
      title: "Konto erstellen",
      description: "Neues Konto registrieren",
      heading: "Konto erstellen",
      subheading:
        "Nach der Registrierung senden wir dir eine Bestätigungs-E-Mail.",
      submit: "Konto erstellen",
      verifySent:
        "Wir haben dir eine Bestätigungs-E-Mail gesendet. Klicke auf den Link, um dein Konto zu aktivieren.",
      checkInbox:
        "Sieh in deinem Posteingang (und im Spam-Ordner) nach einer E-Mail von uns.",
      haveAccount: "Bereits ein Konto?",
      signIn: "Anmelden",
    },
    verifyEmail: {
      title: "E-Mail bestätigen",
      description: "Bestätige deine E-Mail-Adresse",
      heading: "E-Mail wird bestätigt",
      subheading: "Wir prüfen deinen Link.",
      verifying: "Wird bestätigt …",
      success: "E-Mail bestätigt. Weiterleitung …",
      failure: "Bestätigung fehlgeschlagen",
      goLogin: "Zurück zur Anmeldung",
    },
    forgotPassword: {
      title: "Passwort vergessen",
      description: "Passwort zurücksetzen",
      heading: "Passwort vergessen?",
      subheading:
        "Gib deine E-Mail-Adresse ein und wir senden dir einen Link zum Zurücksetzen.",
      submit: "Link senden",
      sent:
        "Falls ein Konto mit dieser E-Mail existiert, ist ein Link unterwegs.",
      backToLogin: "Zurück zur Anmeldung",
    },
    resetPassword: {
      title: "Passwort zurücksetzen",
      description: "Wähle ein neues Passwort",
      heading: "Passwort zurücksetzen",
      subheading: "Wähle ein neues Passwort für dein Konto.",
      submit: "Passwort aktualisieren",
      success:
        "Passwort aktualisiert. Du kannst dich jetzt anmelden.",
      missingToken:
        "Reset-Token fehlt oder ist ungültig.",
    },
  },
  account: {
    title: "Konto",
    description: "Verwalte dein Konto",
    heading: "Konto",
    signOut: "Abmelden",
    saveChanges: "Änderungen speichern",
    profileSaved: "Profil gespeichert",
    updateFailed: "Aktualisierung fehlgeschlagen",
    emailChangeSent:
      "Wir haben einen Bestätigungslink an die neue Adresse gesendet.",
    emailChangeFailed: "E-Mail-Änderung fehlgeschlagen",
    passwordChanged: "Passwort geändert",
    passwordChangeFailed: "Passwortänderung fehlgeschlagen",
    profile: {
      heading: "Profil",
      subheading: "Aktualisiere deinen Namen.",
    },
    email: {
      heading: "E-Mail-Adresse",
      subheading:
        "Du musst die Änderung an der neuen Adresse bestätigen.",
      newEmail: "Neue E-Mail",
      submit: "Bestätigung senden",
    },
    password: {
      heading: "Passwort",
      subheading:
        "Wenn du dein Passwort änderst, werden alle anderen Sitzungen abgemeldet.",
      current: "Aktuelles Passwort",
      submit: "Passwort aktualisieren",
    },
  },
  admin: {
    nav: {
      heading: "Admin",
      dashboard: "Übersicht",
      users: "Benutzer",
      settings: "Einstellungen",
    },
    dashboard: {
      title: "Admin-Übersicht",
      description: "Admin-Übersicht",
      heading: "Übersicht",
      subheading: "Schneller Überblick über deine Anwendung.",
    },
    stats: {
      totalUsers: "Benutzer gesamt",
      verifiedUsers: "Bestätigte Benutzer",
      signupsToday: "Registrierungen heute",
    },
    users: {
      title: "Benutzer",
      description: "Verwalte die Benutzer der Anwendung",
      heading: "Benutzer",
      subheading: "Suche, sieh und verwalte Benutzer.",
      searchPlaceholder: "Name oder E-Mail suchen",
      cols: {
        name: "Name",
        email: "E-Mail",
        role: "Rolle",
        verified: "Bestätigt",
        status: "Status",
        created: "Erstellt",
      },
      banned: "Gesperrt",
      active: "Aktiv",
      empty: "Keine Benutzer entsprechen diesem Filter.",
      pageOf: "Seite {page} von {totalPages} · {total} gesamt",
    },
    user: {
      title: "Benutzer",
      description: "Benutzer bearbeiten",
      saved: "Benutzer gespeichert",
      saveFailed: "Speichern fehlgeschlagen",
      banned: "Benutzer gesperrt",
      unbanned: "Benutzer entsperrt",
      banFailed: "Sperren fehlgeschlagen",
      deleted: "Benutzer gelöscht",
      deleteFailed: "Löschen fehlgeschlagen",
      confirmDelete:
        "Diesen Benutzer dauerhaft löschen? Dies kann nicht rückgängig gemacht werden.",
      save: "Speichern",
      profile: {
        heading: "Profil",
        subheading: "Benutzerprofil und Rolle bearbeiten.",
      },
      danger: {
        heading: "Gefährliche Aktionen",
        subheading: "Vorsicht — diese Aktionen sind sofort wirksam.",
      },
      banLabel: "Benutzer sperren",
      banHelp:
        "Gesperrte Benutzer können sich nicht anmelden oder neue Sitzungen erstellen.",
      ban: "Sperren",
      unbanLabel: "Benutzer entsperren",
      unbanHelp: "Erlaube diesem Benutzer wieder die Anmeldung.",
      unban: "Entsperren",
      deleteLabel: "Benutzer löschen",
      deleteHelp:
        "Entfernt den Benutzer, Sitzungen und Konten dauerhaft.",
      delete: "Löschen",
    },
    settings: {
      title: "Einstellungen",
      description: "Anwendungseinstellungen",
      heading: "Einstellungen",
      subheading: "Anwendungsweite Konfiguration.",
      placeholder: {
        heading: "Demnächst",
        body: "Füge hier deine Anwendungseinstellungen hinzu.",
      },
    },
  },
};
