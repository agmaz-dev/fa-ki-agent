import type { Translation } from "../../catalog";

export const data: Translation["data"] = {
  title: "Daten",
  description: "Chats von anderen Plattformen importieren oder deine eigenen exportieren.",
  import: {
    title: "Import",
    description:
      "Unterstützt Exporte von ChatGPT, Claude.ai, OpenWebUI und FA KI Agent.",
    fileTitle: "Importdatei",
    fileDescription:
      "Wähle eine heruntergeladene JSON- oder ZIP-Datei. Der Import übernimmt sichtbaren Chattext und Denkschritte, aber keine Anhänge, Bilder oder Verzweigungen.",
    importing: "Wird importiert…",
    chooseFile: "Datei auswählen",
    failedWithStatus: "Import fehlgeschlagen ({{status}})",
    failed: "Import fehlgeschlagen.",
    completeTitle: "Import abgeschlossen",
    completeChats_one: "{{count}} Chat aus {{format}} importiert.",
    completeChats_other: "{{count}} Chats aus {{format}} importiert.",
    completeWithMemories: "{{chats}} und {{memories}} aus {{format}} importiert.",
    chatCount_one: "{{count}} Chat",
    chatCount_other: "{{count}} Chats",
    memoryCount_one: "{{count}} Erinnerung",
    memoryCount_other: "{{count}} Erinnerungen",
  },
  export: {
    title: "Export",
    description: "Alle Chats als eine FA-KI-Agent-JSON-Datei herunterladen.",
    fileTitle: "Exportdatei",
    fileDescription: "Für Backups oder einen verlustfreien erneuten Import.",
    download: "Export herunterladen",
  },
  sharedChats: {
    title: "Geteilte Chats",
    description: "Öffentliche Links zu deinen Unterhaltungen verwalten.",
    loading: "Geteilte Chats werden geladen…",
    updated: "Aktualisiert {{date}}",
    unshare: "Nicht mehr teilen",
    empty: "Keine geteilten Chats.",
  },
  mobile: {
    export: {
      description:
        "Speichere deine Chats als FA-KI-Agent-JSON-Datei für Backups oder einen erneuten Import.",
      action: "Chats exportieren",
      failedWithStatus: "Chats konnten nicht exportiert werden ({{status}}).",
      saved: "Export im ausgewählten Ordner gespeichert.",
    },
    import: {
      description:
        "JSON- oder ZIP-Exporte von ChatGPT, Claude.ai, OpenWebUI und FA KI Agent, bis 50 MB. Sichtbarer Text und Denkschritte bleiben erhalten; Anhänge, Bilder und Verzweigungen werden nicht importiert.",
      chooseFile: "Importdatei auswählen",
      tooLarge: "Importdateien dürfen höchstens 50 MB groß sein.",
      confirmTitle: "Chats importieren?",
      confirmMessage:
        "{{name}} in dein Konto importieren? Wenn du dieselbe Datei erneut importierst, können Duplikate entstehen.",
      complete: "{{chats}}, {{messages}} und {{memories}} importiert.",
      messageCount_one: "{{count}} Nachricht",
      messageCount_other: "{{count}} Nachrichten",
    },
  },
};
