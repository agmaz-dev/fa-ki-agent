import type { Translation } from "../../catalog";

export const personalization: Translation["personalization"] = {
  title: "Personalisierung",
  description: "Erzähl FA KI Agent etwas über dich und verwalte, was es sich zwischen Chats merkt.",
  loading: "Personalisierung wird geladen…",
  loadError: "Personalisierung konnte nicht geladen werden.",
  profile: {
    title: "Über dich",
    description:
      "Diese Felder lassen sich nur hier ändern. Leere Felder werden dem Modell nicht mitgegeben.",
    enabled: {
      title: "Personalisierung verwenden",
      description:
        "Dein Profil und gespeicherte Erinnerungen in Chats einbeziehen und Modellen erlauben, auf Wunsch Erinnerungen zu verwalten. Temporäre Chats nutzen nie Personalisierung.",
    },
    preferredName: {
      title: "Bevorzugter Name",
      description: "Wie soll FA KI Agent dich nennen?",
    },
    occupation: {
      title: "Beruf",
    },
    about: {
      title: "Mehr über dich",
      description: "Interessen, Werte oder Vorlieben, die berücksichtigt werden sollen.",
    },
    optionalPlaceholder: "Optional",
    savedToast: "Personalisierung gespeichert",
    saveError: "Personalisierung konnte nicht gespeichert werden.",
  },
  memories: {
    title: "Gespeicherte Erinnerungen",
    description:
      "Modelle können diese Einträge hinzufügen, ändern oder entfernen, wenn du sie ausdrücklich bittest, sich etwas zu merken oder zu vergessen. Profil und Erinnerungen teilen sich 4 KiB Kontext.",
    usageTooltip:
      "{{bytes}} von {{limit}} Kontext-Bytes inkl. Profil · {{entries}} von {{entryLimit}} Erinnerungen",
    usageBadge: "{{percent}} % belegt",
    clearedToast: "Erinnerungen gelöscht",
    add: "Erinnerung hinzufügen",
    searchPlaceholder: "Erinnerungen durchsuchen",
    emptyTitle: "Noch nichts gemerkt",
    emptyDescription: "Bitte FA KI Agent, sich etwas zu merken, oder füge es selbst hinzu.",
    noMatches: "Keine Erinnerungen passen zu <query>{{query}}</query>.",
    updated: "Aktualisiert {{date}}",
    editAriaLabel: "{{key}} bearbeiten",
    editTitle: "Erinnerung bearbeiten",
    dialog: {
      description: "Gespeicherte Erinnerungen fließen in künftige Chats ein, wenn Personalisierung an ist.",
      valueLabel: "Was soll sich FA KI Agent merken?",
      valueAriaLabel: "Inhalt der Erinnerung",
      valuePlaceholder: "Bevorzugt kurze Antworten.",
      keyLabel: "Bezeichnung",
      keyAriaLabel: "Schlüssel der Erinnerung",
      keyHint:
        "Damit lässt sich die Erinnerung später ändern. Mit einem Buchstaben beginnen; Kleinbuchstaben, Ziffern oder Unterstriche verwenden.",
      updatedToast: "Erinnerung aktualisiert",
      addedToast: "Erinnerung hinzugefügt",
      updateError: "Erinnerung konnte nicht aktualisiert werden.",
      addError: "Erinnerung konnte nicht hinzugefügt werden.",
    },
    deleteDialog: {
      ariaLabel: "{{key}} löschen",
      buttonTitle: "Erinnerung löschen",
      title: "Diese Erinnerung löschen?",
      description: "FA KI Agent bezieht sie dann nicht mehr in künftige Unterhaltungen ein.",
      deletedToast: "Erinnerung gelöscht",
      error: "Erinnerung konnte nicht gelöscht werden.",
    },
    clearDialog: {
      trigger: "Alle löschen",
      title: "Alle Erinnerungen löschen?",
      description:
        "Damit werden alle gespeicherten Erinnerungen endgültig gelöscht. Deine Profilfelder bleiben erhalten.",
      clearing: "Wird gelöscht…",
      error: "Erinnerungen konnten nicht gelöscht werden.",
    },
    searchLabel: "Erinnerungen durchsuchen",
  },
  mobile: {
    openOnWeb: "Im Web öffnen",
    profile: {
      description: "Leere Felder werden dem Modell nicht mitgegeben.",
      enabledDescription:
        "Profil und Erinnerungen in Chats einbeziehen und Modellen erlauben, auf Wunsch Erinnerungen zu verwalten. Temporäre Chats nutzen das nie.",
      saveError: "Personalisierung konnte nicht gespeichert werden.",
      saveLabel: "Personalisierung speichern",
    },
    memories: {
      description:
        "Modelle können diese Einträge ändern, wenn du sie ausdrücklich bittest, sich etwas zu merken oder zu vergessen. Profil und Erinnerungen teilen sich 4 KiB Kontext.",
      deleteError: "Erinnerung konnte nicht gelöscht werden",
      clearError: "Erinnerungen konnten nicht gelöscht werden",
      usageAccessibility:
        "{{percent}} % belegt, {{bytes}} von {{limit}} Kontext-Bytes, {{entries}} von {{entryLimit}} Erinnerungen",
      usageDetail: "{{bytes}} von {{limit}} Bytes · {{entries}} von {{entryLimit}} Erinnerungen",
      clearAllLabel: "Alle Erinnerungen löschen",
      noMatches: "Keine Erinnerungen passen zu „{{query}}“.",
      saveError: "Erinnerung konnte nicht gespeichert werden.",
      keyHint: "Mit einem Buchstaben beginnen; Kleinbuchstaben, Ziffern oder Unterstriche verwenden.",
    },
  },
};
