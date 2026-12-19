import type { Translation } from "../../catalog";

export const settings: Translation["settings"] = {
  general: {
    title: "Allgemein",
    description: "Einstellungen für diesen Browser.",
    messages: {
      title: "Nachrichten",
      description: "Lege fest, welche Details in deinen Unterhaltungen erscheinen.",
      expandActivity: {
        title: "Denkschritte und Werkzeuge ausklappen",
        description: "Denk- und Werkzeugschritte jeder Antwort ohne Klick öffnen.",
      },
      messageStats: {
        title: "Nachrichtenstatistik",
        description: "Token-Anzahl und Geschwindigkeit bei Antworten anzeigen.",
        toggle: "Nachrichtenstatistik anzeigen",
      },
      contextMeter: {
        title: "Kontextanzeige",
        description: "Auslastung des Kontextfensters in der Chat-Kopfzeile anzeigen.",
        toggle: "Kontextanzeige anzeigen",
      },
      sessionCost: {
        title: "Sitzungskosten",
        description: "Sitzungskosten in der Chat-Kopfzeile anzeigen.",
        toggle: "Sitzungskosten anzeigen",
      },
    },
  },
  appearance: {
    title: "Darstellung",
    description: "Lege fest, wie FA KI Agent aussieht.",
    display: {
      title: "Anzeige",
      description: "Auf diesem Gerät gespeichert.",
    },
    theme: {
      title: "Design",
      description: "Festes Design verwenden oder der Systemeinstellung folgen.",
      light: "Hell",
      dark: "Dunkel",
      system: "System",
    },
    accent: {
      title: "Akzentfarbe",
      description: "Farbton der Oberfläche auf diesem Gerät. Standard ist Oliv.",
      selected: "Kräftige Farbe für Knöpfe, Schalter und Auswahl. Gewählt: {{name}}.",
    },
    font: {
      title: "Schriftart",
      description: "Schriftart für die gesamte App.",
      system: "System",
    },
    language: {
      title: "Sprache",
      description: "Sprache der Oberfläche auf diesem Gerät.",
      system: "System",
    },
  },
  alerts: {
    title: "Hinweise",
    description:
      "Wenn eine Chat-Antwort im Hintergrund fertig ist. Nur auf diesem Gerät und nur, solange FA KI Agent geöffnet ist.",
    descriptionWithAgents:
      "Wenn eine Chat-Antwort im Hintergrund fertig ist und wenn ein Agent dich braucht, fertig ist oder fehlschlägt. Nur auf diesem Gerät und nur, solange FA KI Agent geöffnet ist; sonst wird dein Handy benachrichtigt.",
    sound: {
      title: "Ton abspielen",
      description: "Ein kurzer Ton, wenn eine Antwort fertig ist.",
      descriptionWithAgents:
        "Ein kurzer Ton: steigend, wenn ein Agent dich braucht, fallend, wenn er oder eine Antwort fertig ist.",
    },
    system: {
      title: "Systembenachrichtigungen",
      description: "Werden angezeigt, während das Fenster im Hintergrund ist.",
      descriptionWithAgents:
        "Werden angezeigt, während das Fenster im Hintergrund ist. Im Vordergrund erscheinen Agent-Hinweise stattdessen in der Ecke.",
      unsupported: "Systembenachrichtigungen brauchen einen unterstützten Browser über HTTPS oder die Desktop-App.",
      blocked:
        "Erlaube Benachrichtigungen für diese Seite in den Browser- oder Systemeinstellungen und schalte das dann wieder ein.",
    },
  },
  nav: {
    ariaLabel: "Einstellungen",
    pageSelectLabel: "Einstellungsseite",
    groups: {
      preferences: "Einstellungen",
      account: "Konto",
      administration: "Verwaltung",
    },
    items: {
      general: "Allgemein",
      personalization: "Personalisierung",
      tools: "Werkzeuge",
      profile: "Profil",
      security: "Sicherheit",
      data: "Daten",
      models: "Modelle",
      localModels: "Lokale Modelle",
      finetuning: "Feintuning",
      remote: "Fernzugriff",
      services: "Dienste",
      agents: "Agenten",
      users: "Benutzer",
    },
  },
  pairs: {
    keyLabel: "{{label}} Schlüssel {{index}}",
    valueLabel: "{{label}} Wert {{index}}",
  },
  mobile: {
    common: {
      openInBrowser: "Im Browser öffnen",
    },
    unsaved: {
      title: "Änderungen verwerfen?",
      message: "Deine Änderungen wurden nicht gespeichert.",
      keepEditing: "Weiter bearbeiten",
      discard: "Verwerfen",
    },
    errors: {
      requestFailed: "Die Anfrage konnte nicht abgeschlossen werden.",
      openBrowserFailed: "Browser konnte nicht geöffnet werden",
      adminRequired: "Administratorrechte erforderlich.",
      settingUnavailable: "Diese Einstellung ist nicht verfügbar. Prüfe deine Serverversion.",
      serviceNotInstalled: "Dieser Dienst ist nicht installiert. Führe overtchat setup auf dem Server aus.",
    },
    index: {
      yourProfile: "Dein Profil",
      chatAndTools: "Chat & Werkzeuge",
      notifications: "Benachrichtigungen",
      dataAndBackups: "Daten & Backups",
      adminDescription: "Änderungen hier gelten für alle auf diesem Server.",
      agentConnections: "Agent-Verbindungen",
      appGroup: "App",
      server: "Server",
      about: "Über",
      signOutFailed: "Abmelden fehlgeschlagen.",
    },
    about: {
      appVersion: "App-Version",
      unknown: "Unbekannt",
      build: "Build",
      development: "Entwicklung",
      serverVersion: "Serverversion",
    },
    server: {
      connectedServer: "Verbundener Server",
      address: "Adresse",
      openInBrowser: "Server im Browser öffnen",
      changeDescription: "Beim Serverwechsel wirst du auf diesem Gerät abgemeldet.",
      confirmTitle: "Server wechseln?",
      confirmMessage: "Du wirst auf diesem Gerät abgemeldet, bevor du einen anderen Server wählst.",
      changeServer: "Server wechseln",
    },
    chat: {
      messagesDescription: "Anzeigeeinstellungen für dieses Gerät.",
      expandActivityDetail: "Denk- und Werkzeugschritte jeder Antwort ohne Tippen öffnen.",
      messageStatsDetail: "Token-Anzahl und Geschwindigkeit unter den Antworten.",
      contextMeterDetail: "Kontextring in der Chat-Kopfzeile.",
      sessionCostDetail: "Erfasste Kosten in den Nutzungsdetails, wenn Preise verfügbar sind.",
    },
    notifications: {
      responsesTitle: "Antworten",
      responsesDescription: "Für dieses Gerät und Konto auf diesem Server.",
      chatResponsesTitle: "Chat-Antworten",
      chatResponsesDetail: "Wenn eine gespeicherte Chat-Antwort fertig ist.",
      agentActivityTitle: "Agent-Aktivität",
      agentActivityDetail: "Wenn ein Agent eine Freigabe oder Antwort braucht, fertig ist oder fehlschlägt.",
      signInRequestsTitle: "Anmeldeanfragen",
      signInRequestsDetail:
        "Anmeldungen bei deinem Konto auf diesem Handy bestätigen, statt einen Code einzugeben.",
      privacyTitle: "Datenschutz",
      showPreviewsTitle: "Vorschau anzeigen",
      showPreviewsDetail:
        "Chattitel und -text, Namen von Agent-Sitzungen, Fragen und Antworten von Agenten sowie den anmeldenden Browser oder die App einbeziehen. Vorschauen laufen über Expo und Apple oder Google und können auf dem Sperrbildschirm erscheinen.",
      phoneSettingsTitle: "Benachrichtigungseinstellungen des Handys",
      phoneSettingsDetail: "Berechtigung, Töne und Anzeige auf dem Sperrbildschirm",
      securityTitle: "Sicherheit",
    },
    appearance: {
      searchFont: "Schriftart suchen",
      searchLanguage: "Sprache suchen",
    },
  },
};
