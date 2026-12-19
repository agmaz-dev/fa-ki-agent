import type { Translation } from "../../catalog";

export const auth: Translation["auth"] = {
  fields: {
    name: "Name",
    email: "E-Mail",
    password: "Passwort",
  },
  actions: {
    signOut: "Abmelden",
    signingOut: "Wird abgemeldet…",
  },
  desktopServer: {
    connectedTo: "Verbunden mit <host>{{host}}</host>",
    changeServer: "Server wechseln",
  },
  login: {
    title: "Willkommen zurück",
    subtitle: "Melde dich an, um fortzufahren.",
    submit: "Anmelden",
    submitting: "Wird angemeldet…",
    failed: "Anmeldung fehlgeschlagen",
    or: "oder",
    ssoContinue: "Weiter mit {{provider}}",
    ssoWaiting: "Warte auf {{provider}}…",
    ssoInBrowser:
      "Schließe die Anmeldung im Browser ab. Um neu zu beginnen, wähle „Weiter mit {{provider}}“.",
    forgotPassword: "Passwort vergessen?",
    recoveryAdmin:
      "Wende dich an den Administrator deines Servers, um dein Passwort zurückzusetzen. Bist du selbst Admin, kann dir auch ein anderer Administrator helfen.",
    recoveryCli:
      "Wenn alle Administratoren ausgesperrt sind, kann der Serverbesitzer auf dem Server <resetPassword>{{resetPassword}}</resetPassword> ausführen, oder <resetTwoFactor>{{resetTwoFactor}}</resetTwoFactor> bei verlorenem Authenticator.",
  },
  signup: {
    title: "Erstes Konto erstellen",
    subtitle: "Das wird das Admin-Konto. Danach ist die Registrierung geschlossen.",
    setupCode: "Einrichtungscode",
    setupCodeHint:
      "Verwende den Code aus dem Installer, führe overtchat status auf dem Server aus oder sieh in die Logs des App-Containers.",
    passwordHint: "Mindestens 8 Zeichen.",
    submit: "Konto erstellen",
    failed: "Registrierung fehlgeschlagen",
  },
  sso: {
    errors: {
      signupDisabled:
        "Zu deinem {{provider}}-Konto gibt es auf diesem Server kein FA-KI-Agent-Konto. Bitte deinen Administrator, dich hinzuzufügen.",
      accountNotLinked:
        "Dein {{provider}}-Konto konnte deinem FA-KI-Agent-Konto nicht zugeordnet werden. Bitte deinen Administrator um Hilfe.",
      emailMissing:
        "{{provider}} hat deine E-Mail-Adresse nicht übermittelt, daher weiß FA KI Agent nicht, wer du bist. Bitte deinen Administrator, die Einrichtung zu prüfen.",
      banned: "Dein Konto auf diesem Server ist deaktiviert. Bitte deinen Administrator um Hilfe.",
      cancelled: "Die Anmeldung wurde abgebrochen.",
      expired: "Die Anmeldung hat zu lange gedauert. Versuch es erneut.",
      generic:
        "Anmeldung mit {{provider}} fehlgeschlagen. Versuch es erneut und frag deinen Administrator, wenn es weiter passiert.",
    },
  },
  signInRequest: {
    title: "Meldest du dich gerade an?",
    instruction: "Wähle die Zahl, die auf dem Anmeldebildschirm angezeigt wird.",
    choicesLabel: "Zahlenauswahl",
    deny: "Nein, das bin ich nicht",
    toast: {
      approvedTitle: "Anmeldung bestätigt",
      mismatchTitle: "Anmeldung blockiert",
      mismatchDescription:
        "Die Zahl hat nicht gepasst. Wenn du dich angemeldet hast, versuch es erneut; wenn nicht, ändere dein Passwort.",
      deniedTitle: "Anmeldung abgelehnt",
      deniedDescription: "Wenn du das nicht warst, ändere dein Passwort.",
      expiredTitle: "Diese Anfrage ist abgelaufen",
      errorTitle: "Anmeldeanfrage konnte nicht beantwortet werden",
      errorDescription: "Prüfe deine Verbindung und versuch es erneut.",
    },
  },
  twoFactor: {
    methods: {
      useAuthenticator: "Authenticator-App verwenden",
      useBackupCode: "Backup-Code verwenden",
      approveOnAnotherDevice: "Auf einem anderen Gerät bestätigen",
    },
    code: {
      title: "Zwei-Faktor-Authentifizierung",
      totpDescription: "Gib den 6-stelligen Code aus deiner Authenticator-App ein.",
      backupDescription: "Gib einen der Backup-Codes ein, die du bei der Einrichtung gespeichert hast.",
      totpLabel: "Bestätigungscode",
      backupLabel: "Backup-Code",
      verify: "Bestätigen",
      verifying: "Wird geprüft…",
      lostHelp:
        "Authenticator und Backup-Codes verloren? Bitte einen Server-Administrator, Zwei-Faktor für dich zurückzusetzen.",
    },
    approval: {
      title: "Diese Anmeldung bestätigen",
      description:
        "Öffne FA KI Agent auf einem Handy oder Computer, auf dem du angemeldet bist, und wähle diese Zahl.",
      sendNewRequest: "Neue Anfrage senden",
      sendingLabel: "Anfrage wird gesendet",
      numberLabel: "Zahl {{number}}",
      sending: "Anfrage wird gesendet…",
      verifying: "Bestätigt. Wird angemeldet…",
      waiting: "Warte auf Bestätigung…",
      networkError: "Server nicht erreichbar. Prüfe deine Verbindung und versuch es erneut.",
      ended: {
        denied: "Die Anmeldung wurde auf deinem anderen Gerät abgelehnt.",
        mismatch: "Es wurde die falsche Zahl gewählt, deshalb wurde die Anmeldung blockiert.",
        expired: "Die Anfrage ist abgelaufen. Sende eine neue oder nutze eine andere Methode.",
      },
    },
    errors: {
      noApprovers: "Du bist auf keinem anderen Gerät angemeldet. Nutze stattdessen deine Authenticator-App.",
      tooManyRequests:
        "Zu viele Anmeldeanfragen. Warte ein paar Minuten oder nutze deine Authenticator-App.",
      invalidCode: "Der Code hat nicht funktioniert. Prüfe deinen Authenticator und versuch es erneut.",
      invalidBackupCode: "Der Backup-Code hat nicht funktioniert oder wurde schon verwendet.",
      expired: "Diese Anmeldung ist abgelaufen. Gib dein Passwort erneut ein.",
      tooManyAttempts: "Zu viele falsche Codes. Gib dein Passwort erneut ein.",
      temporarilyLocked: "Zu viele falsche Codes. Warte 15 Minuten und versuch es dann erneut.",
      fallback: "Der Code konnte nicht geprüft werden. Versuch es erneut.",
    },
    required: {
      title: "Zwei-Faktor-Authentifizierung einrichten",
      description:
        "Auf diesem Server müssen sich Administratoren zusätzlich zum Passwort mit einem Code aus einer Authenticator-App anmelden.",
    },
    prompt: {
      title: "Schütze dein Konto",
      description:
        "Schalte die Zwei-Faktor-Authentifizierung ein, damit ein gestohlenes Passwort nicht reicht. Bei der Anmeldung wird dann zusätzlich ein Code aus einer Authenticator-App auf deinem Handy abgefragt. Das dauert etwa eine Minute.",
      setup: "Zwei-Faktor einrichten",
      settingsHint: "Du findest das jederzeit unter Einstellungen → Sicherheit.",
    },
    setup: {
      confirmPassword: "Passwort bestätigen",
      checking: "Wird geprüft…",
      startFailed: "Zwei-Faktor-Einrichtung konnte nicht gestartet werden.",
      scanStep:
        "<lead>1. Scanne diesen Code</lead> mit einer Authenticator-App wie 1Password, Google Authenticator oder Authy.",
      qrLabel: "Einrichtungscode für den Authenticator",
      manualKey: "Scannen klappt nicht? Gib stattdessen diesen Schlüssel ein: <key>{{key}}</key>",
      verifyStep: "2. Gib den angezeigten 6-stelligen Code ein",
      turnOn: "Zwei-Faktor einschalten",
      backupCodesIntro:
        "Zwei-Faktor ist an. Bewahre diese Backup-Codes sicher auf. Jeder meldet dich einmal an, falls du deinen Authenticator verlierst.",
    },
    backupCodes: {
      listLabel: "Backup-Codes",
      saved: "Ich habe sie gespeichert",
    },
  },
  mobile: {
    unexpectedSessionResponse:
      "Der Server hat nicht wie FA KI Agent geantwortet. Möglicherweise steht ein Proxy oder eine WLAN-Anmeldeseite dazwischen.",
    login: {
      approvalDescription:
        "Öffne FA KI Agent auf einem Computer oder anderen Gerät, auf dem du angemeldet bist, und wähle diese Zahl.",
      verifyFailed: "Der Code konnte nicht geprüft werden.",
      recoveryAlertMessage:
        "Wende dich an den Administrator deines Servers, um dein Passwort zurückzusetzen. Bist du selbst Admin, kann dir auch ein anderer Administrator helfen.\n\nWenn alle Administratoren ausgesperrt sind, kann der Serverbesitzer auf dem Server overtchat reset-password ausführen, oder overtchat reset-two-factor bei verlorenem Authenticator.",
      changeServerShort: "Ändern",
      serverLabel: "Server: {{origin}}",
    },
    requiredTwoFactor: {
      description:
        "Auf diesem Server müssen sich Administratoren zusätzlich zum Passwort mit einem Code aus einer Authenticator-App anmelden. Richte es im Web ein und komm dann zurück.",
      setupOnWeb: "Im Web einrichten",
      doneSetup: "Ich habe es eingerichtet",
    },
    signInRequest: {
      screenTitle: "Anmeldeanfrage",
      expiredBody: "Diese Anmeldeanfrage wartet nicht mehr. Sie wurde beantwortet oder ist abgelaufen.",
      footnote: "Wenn du nicht gerade versucht hast, dich anzumelden, kennt womöglich jemand dein Passwort.",
      loadError: "Anmeldeanfragen konnten nicht geladen werden.",
      answerError: "Anmeldeanfrage konnte nicht beantwortet werden. Versuch es erneut.",
    },
  },
};
