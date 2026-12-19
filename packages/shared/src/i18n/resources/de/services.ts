import type { Translation } from "../../catalog";

export const services: Translation["services"] = {
  browserHome: {
    title: "Seitenbrowser",
    label: "Startseite",
    description: "Diese Adresse öffnet sich über die Browser-Schaltfläche. Leer lassen, um Google zu verwenden.",
    saved: "Startseite gespeichert.",
    invalid: "Gib eine gültige Webadresse ein.",
    error: "Die Startseite konnte nicht geladen oder gespeichert werden.",
  },
  page: {
    title: "Dienste",
    description:
      "Such- und Sprachanbieter für diesen Server verwalten. Lokale Dienste werden mit overtchat setup installiert.",
    loading: "Dienste werden geladen…",
    loadError: "Serverdienste konnten nicht geladen werden.",
  },
  capabilities: {
    search: {
      title: "Websuche",
      description: "Wähle den Anbieter, den FA KI Agent zuerst versucht.",
      providerLabel: "Anbieter für die Websuche",
      updatedTitle: "Websuche aktualisiert",
      updateErrorTitle: "Websuche konnte nicht aktualisiert werden",
      providers: {
        bundled: "Mitgeliefertes SearXNG",
        brave: "Brave Search API",
        keenable: "Keenable Search API",
        searxng: "Vorhandenes SearXNG",
        disabled: "Deaktiviert",
      },
    },
    tts: {
      title: "Sprachausgabe",
      description: "Wähle den Anbieter für alle auf diesem Server.",
      providerLabel: "Anbieter für die Sprachausgabe",
      updatedTitle: "Sprachausgabe aktualisiert",
      updateErrorTitle: "Sprachausgabe konnte nicht aktualisiert werden",
      providers: {
        bundled: "Mitgelieferte Stimme (Qwen3-TTS)",
        "openai-compatible": "OpenAI-kompatible API",
        disabled: "Deaktiviert",
      },
    },
    stt: {
      title: "Spracherkennung",
      description: "Wähle den Anbieter für alle auf diesem Server.",
      providerLabel: "Anbieter für die Spracherkennung",
      updatedTitle: "Spracherkennung aktualisiert",
      updateErrorTitle: "Spracherkennung konnte nicht aktualisiert werden",
      providers: {
        bundled: "Mitgeliefertes Parakeet",
        "openai-compatible": "OpenAI-kompatible API",
        disabled: "Deaktiviert",
      },
    },
  },
  fields: {
    providerTitle: "Anbieter",
    bundledMissingDescription: "{{provider}} ist auf diesem Server nicht installiert. Führe aus: overtchat setup",
    providerOptionNotInstalled: "{{provider}} – nicht installiert",
    apiBaseUrlTitle: "API-Basis-URL",
    apiKeyTitle: "API-Schlüssel",
    apiKeyConfiguredDescription: "Ein Schlüssel ist hinterlegt. Leer lassen, um ihn zu behalten.",
    keenableKeyConfiguredDescription:
      "Ein Schlüssel ist hinterlegt. Leer lassen, um ihn zu behalten. Nach seiner Standard-Datenrichtlinie protokolliert Keenable Suchanfrage, Ergebnisse, Server-IP und User-Agent – mit oder ohne Schlüssel – ohne feste Aufbewahrungsfrist.",
    keenableKeyOptionalDescription:
      "Optional. Ohne keen_-Schlüssel nutzt FA KI Agent den schlüssellosen Endpunkt von Keenable, der begrenzt ist. Nach seiner Standard-Datenrichtlinie protokolliert Keenable Suchanfrage, Ergebnisse, Server-IP und User-Agent – mit oder ohne Schlüssel – ohne feste Aufbewahrungsfrist.",
    searchOrderTitle: "Suchreihenfolge",
    searchOrderDescription:
      "Wenn dein Hauptanbieter ausfällt, versucht FA KI Agent kostenlose Suchanbieter.",
    modelTitle: "Modell",
    defaultVoiceTitle: "Standardstimme",
  },
  actions: {
    testing: "Wird getestet…",
    testConnection: "Verbindung testen",
  },
  errors: {
    updateUnchanged: "Der Anbieter wurde nicht geändert.",
    connectFailed: "Verbindung zum Anbieter fehlgeschlagen.",
    loadCapabilitiesFailed: "Serverfunktionen konnten nicht geladen werden.",
    serviceRequestFailed: "Die Dienstanfrage konnte nicht abgeschlossen werden.",
  },
  voice: {
    title: "Live-Sprache",
    description:
      "Live-Unterhaltungen, die man unterbrechen kann, mit den Sprachanbietern oben und dem gewählten Chatmodell.",
    statusTitle: "Status",
    configuredLabel: "Eingerichtet",
    configuredDescription: "Live-Sprachunterhaltungen sind auf diesem Server verfügbar.",
    notInstalledLabel: "Nicht installiert",
    notInstalledDescription: "Führe overtchat setup aus und aktiviere Live-Sprachunterhaltungen.",
    needsSttLabel: "Spracherkennung nötig",
    needsSttDescription: "Wähle oben einen Anbieter für die Spracherkennung.",
    needsTtsLabel: "Sprachausgabe nötig",
    needsTtsDescription: "Wähle oben einen Anbieter für die Sprachausgabe.",
    incompleteSetupLabel: "Einrichtung unvollständig",
    incompleteSetupDescription: "Führe overtchat setup aus, um die Live-Sprache zu reparieren.",
  },
  mobile: {
    list: {
      sectionTitle: "Serverdienste",
      sectionDescription: "Diese Anbieter werden von allen auf diesem Server genutzt.",
    },
    status: {
      needsSetup: "Einrichtung nötig",
      unavailable: "Nicht verfügbar",
      disabled: "Deaktiviert",
    },
    voice: {
      rowTitle: "Sprachunterhaltungen",
      readyDetail: "Bereit für Live-Sprachunterhaltungen.",
      unavailableDetail:
        "Erfordert installierte Live-Sprache und eingerichtete Sprachanbieter. Führe overtchat setup auf dem Server aus, um sie zu installieren oder zu reparieren.",
    },
    detail: {
      fallbackTitle: "Dienst",
      notFound: "Dienst nicht gefunden.",
      providerDescription: "Änderungen gelten für alle auf diesem Server.",
      notInstalledDetail: "Führe overtchat setup auf dem Server aus, um diesen Dienst zu installieren.",
      apiKeySavedHint: "Ein Schlüssel ist gespeichert. Leer lassen, um ihn zu behalten.",
      apiKeyEmptyHint: "Gib den Schlüssel deines Anbieters ein.",
      searchFallbackNote:
        "Wenn der Hauptsuchanbieter ausfällt, versucht FA KI Agent kostenlose Suchanbieter.",
      save: "Dienst speichern",
      saved: "Dienst gespeichert",
    },
  },
};
