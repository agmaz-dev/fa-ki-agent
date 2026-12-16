# OvertChat Feri – Projektstand

Ort: `~/Desktop/Claude/overtchat-feri.nosync` (Verknüpfung `overtchat-feri` daneben; „.nosync“ = nicht in iCloud, Code liegt auf GitHub). Seit 09.12.2026; vorher ~/Projekte. Keine Verknüpfungen innerhalb des Projekts (node_modules o. ä.) – das bricht Turbopack/better-sqlite3. Regel: nur im freigegebenen Ordner `~/Desktop/Claude` arbeiten und anlegen; außerhalb nichts ohne Rückfrage.

Fork von yoloyash/overtchat (MIT), angepasst für Feridun. Ziel-Repo: agmaz-dev/overtchat-feri (privat).

## Stand (2026-12-06)
- Deutsch komplett als neue Sprache `de` ergänzt und als Standard gesetzt (`packages/shared/src/i18n/`).
  - Alle 21 Namensräume in `resources/de/` übersetzt (Web, Desktop, Handy-App teilen dieselben Texte).
  - Fallback bei unbekannter Systemsprache: Deutsch.
  - Android/iOS-Berechtigungstexte in `apps/mobile/app.json` auf Deutsch.
- Tests angepasst (Englisch-Wortlaut-Tests setzen `en` explizit); `packages/shared` 61/61 grün, `npm run typecheck` (alle 10 Pakete) grün.
- Basis-Version: Upstream-Commit 33b714f3 (App 0.38.0).

- Eigene App-Identität: Desktop „OvertChat Feri“ (appId de.agmaz.overtchatferi, Datenordner overtchat-feri), Android-Paket de.agmaz.overtchatferi. Upstream-Auto-Updates in der Desktop-App ausgeschaltet.
- Sprachausgabe: Kokoro entfernt, ersetzt durch Phonon 40M multilingual (Gradium) mit Stimme „Anton“ über `ptts` (wie in Jan Deutsch / IDI-KI-). Code: `speech/apple/server.py`. Alte Anfragen mit model „kokoro“/beliebiger Stimme werden von Anton gesprochen.
  - Laufzeitdateien liegen auf dem Mac in `~/.local/share/overtchat/apple-speech/phonon/` (ptts 0.8.1, phonon-40m-multilingual, anton.safetensors – kopiert aus „Jan Deutsch.app“). Phonon-Modell ist CC BY-NC (nur privat).
- Diktieren: Parakeet TDT 0.6b v3 (MLX) eingeschaltet (Apple-Sprachdienst Port 5093, Fähigkeiten tts+stt).
- Laufender Server nutzt eigenes Image `overtchat-feri-app:0.38.0-de` (stack.env, Backups: stack.env.vor-feri-de, stack.env.vor-phonon; DB-Backup chat.vor-phonon.db im Volume).
- Tests erzwingen Englisch per Setup-Datei (web/mobile vitest.setup.ts, desktop test-setup.ts). Alle grün: shared 61, web 2617, mobile 494, desktop 38, speech 8.

## Versionen
- Node 22 (laut engines; lokal Homebrew node@22 unter /opt/homebrew/opt/node@22/bin), npm 10.9.8 laut packageManager.
- ptts 0.8.1 (gradium-ai/xn-ptts), Electron 44.9.3, Expo SDK 56, React Native 0.85.3.
- APK-Bau im Docker-Container (linux/amd64, JDK 17, Android SDK 36): `scripts/feri/apk-builder/` (Ausgabe dist/mobile/OvertChat-Feri.apk).

## Offene Punkte
- (erledigt 2026-12-06) Repo agmaz-dev/overtchat-feri privat angelegt und gepusht (Branch main), Upstream als Remote `upstream`.
- Claude und ChatGPT als normale Chat-Modelle über die Abos (Claude Code / Codex CLI) – keine Agenten.
- Experimentelle Antigravity-Brücke (macOS-Bedienungshilfen).
- Achtung: `overtchat update`/`setup` setzt Image und Sprachdienst auf Upstream zurück – nicht ausführen.
- Phonon-Dateien sind noch nicht im Setup automatisiert (manuell installiert).
- kokoro/torch noch in speech/apple/requirements.lock (ungenutzt) – beim nächsten Lock entfernen.
- Später: Lokale Modelle direkt in OvertChat Feri (Mac-App): Hugging-Face-Suche/Download, MLX-Laufzeit eingebaut, automatisch als Chat-Modell und für Agenten verfügbar. Ziel-Mac: neues MacBook mit 128 GB.

## Stand 06.12.2026 – Bauen nur auf GitHub, Sprachdienst an Desktop-App gekoppelt
- Nie lokal bauen. APK: Workflow `feri-apk.yml` → Release `apk-aktuell`. Mac-App: `feri-desktop.yml` → Release `desktop-aktuell` (ZIP, Apple Silicon, ad-hoc signiert).
- Sprachdienst (Phonon/Parakeet) läuft nur, solange die Desktop-App offen ist: `apps/desktop/src/main/speech.ts` macht `launchctl bootstrap/kickstart` beim Start und `bootout` beim Beenden.
- LaunchAgent `~/Library/LaunchAgents/com.overtchat.speech.4e932f157b26.plist` auf RunAtLoad=false, KeepAlive={SuccessfulExit=false} gestellt (Sicherung: `~/.local/share/overtchat/apple-speech/*.plist.vor-feri-kopplung`). `overtchat setup/update` würde das zurücksetzen.
- Folge: Diktieren/Vorlesen über Web/Handy geht nur, solange die Desktop-App offen ist.

## Mac-Werkzeuge (MCP) – 06.12.2026
- `scripts/feri/mac-tools/server.py` (MCP SDK 2.3, MCPServer, Streamable HTTP) → installiert in `~/.local/share/overtchat/mac-tools/` (venv, server.py, token chmod 600, Log).
- Werkzeuge: befehl_ausfuehren, datei_lesen, datei_schreiben, ordner_auflisten, app_oeffnen, applescript. Nur 127.0.0.1:5094, Bearer-Token Pflicht (401 ohne).
- LaunchAgent `de.agmaz.overtchatferi.mactools` (RunAtLoad=false); Desktop-App startet/stoppt ihn zusammen mit dem Sprachdienst (`speech.ts`, PREFIXES).
- In OvertChat als MCP-Server „Mac“ eingetragen (DB-Zeile mcp_servers, availability=admins, URL http://host.docker.internal:5094/mcp, Header Authorization). DB-Sicherung: `/app/data/chat.vor-mac-tools.db`.
- Wichtig: Wer als Admin chattet, kann damit Befehle auf dem Mac ausführen.

## Server-Image über GitHub – 06.12.2026
- Workflow `feri-server-image.yml` (ubuntu-24.04-arm) → Release `server-aktuell` (tar.gz). Einspielen: herunterladen, `docker load`, taggen, `OVERTCHAT_APP_IMAGE` in stack.env, `docker compose -p overtchat ... up -d app`.
- Läuft: `overtchat-feri-app:0.38.0-de-2` (Chat scrollt bei laufender Antwort mit, bis man selbst hochscrollt). Altes Image `0.38.0-de` bleibt als Rückfall; Sicherung `stack.env.vor-scroll-fix`.

## APK-Bau (Stand 06.12.2026)
- Nur über GitHub Actions: `.github/workflows/feri-apk.yml` (manuell oder bei Push in apps/mobile, packages/shared). Nie lokal bauen.
- Ergebnis: Release `apk-aktuell` mit `OvertChat-Feri.apk` (arm64, ~93 MB). Erster Bau ~45 min.
- Läufer braucht 10 GB Auslagerungsspeicher und `--max-workers=2`, sonst bricht er wegen Speichermangel ab.
- `scripts/feri/apk-builder/` (lokaler Docker-Bau) ist veraltet.
- Desktop-App liegt unter /Applications/OvertChat Feri.app.
- Browser-Werkzeuge (Playwright 1.65, Chromium headless in ~/Library/Caches/ms-playwright): seite_oeffnen (auch im Browser des Nutzers), seite_ansehen, html_zeigen (speichert in ~/OvertChat-Seiten/), seite_klicken, seite_ausfuellen. Liefern JPEG-Bildschirmfoto + sichtbaren Text.
- Chat zeigt Bilder aus MCP-Ergebnissen als Bild (ChainOfThought.tsx, McpStep) statt Base64-Text.

## Browser-Leiste im Desktop-Fenster
- `apps/desktop/src/main/side-browser.ts`: Web-Links aus dem Chat öffnen rechts im Fenster (WebContentsView, eigene Session). Der Chat wird per CSS schmaler gemacht.
- Der Mac-Werkzeug-Server (`server.py`, `_show`) schreibt Adressen nach `~/.local/share/overtchat/mac-tools/browser-open`; die App zeigt sie an. Läuft die App nicht (Marker `browser-panel`), öffnet er den normalen Browser.
- Server-Image 0.38.0-de-3 (zeigt Bildschirmfotos der Werkzeuge im Chat), Sicherung: `stack.env.vor-browser-bild`.

## Umbau nach Vorschau (08.12.2026, Branch feri-vorschau-umbau)
- Vorgabe: docs/vorschau/Vorschau-Entscheidungen.md (1:1 umgesetzt).
- Neue Einstellungsseiten (nur Admin): Lokale Modelle, Feintuning, Fernzugriff. Code in apps/web/components/settings/feri/, Hilfen in apps/web/lib/feri/, APIs unter apps/web/app/api/feri/ (local-ai-Proxy, training-chats, openrouter/{key,add,credits}, connectors, telegram, usage).
- Lokaler KI-Dienst: scripts/feri/local-ai/server.py, läuft als LaunchAgent de.agmaz.overtchatferi.localai auf 127.0.0.1:5095 (Token in ~/.local/share/overtchat/local-ai/token). Docker erreicht ihn über host.docker.internal:5095; Token per FERI_LOCAL_AI_TOKEN oder /app/data/feri-settings.json {"localAi":{"token":…}}. GGUF braucht `brew install llama.cpp`.
- Fernzugriff: Desktop schaltet den LaunchAgent com.cloudflare.cloudflared (apps/desktop/src/main/tunnel.ts), beim App-Start aus.
- Chat: Modellwahl im Kopf, Denken-Knopf (Aus/Niedrig/Mittel/Hoch) im Eingabefeld, Nutzungsdetails mit OpenRouter-Guthaben. Seite „Nutzung“ ersetzt die Rangliste. Agenten-Startseite = Team (Leiter/Helfer).
- Werkzeuge: Konnektoren GitHub/Cloudflare/Hugging Face (als MCP-Server) und Telegram.
- i18n: Namensraum `feri`; fr und zh-CN verweisen auf de (Test verlangt gleiche Schlüssel, ≤5 % englisch).
- Tests nur mit Node 22 (/opt/homebrew/opt/node@22/bin), sonst bricht better-sqlite3.
- Eingespielt 08.12.2026: Server-Image `overtchat-feri-app:0.38.0-de-7` (Sicherungen: `stack.env.vor-vorschau-umbau`, DB `/app/data/chat.vor-vorschau-umbau.db`), Token für lokale KI in `/app/data/feri-settings.json`. Desktop-App neu (alte unter `~/Applications-Sicherung/OvertChat Feri.vor-vorschau-umbau.app`).
- Nach jedem Desktop-Bau fragt macOS einmal nach dem Schlüsselbund-Zugriff (ad-hoc-Signatur ändert sich) – bis zur Bestätigung hängt die App beim Start.
- Offen: Tunnel wurde beim App-Start nicht ausgeschaltet (cloudflared lief weiter); lokaler KI-Dienst lief noch als alter launchd-Job und wird erst nach Bestätigung des Schlüsselbunds von der App übernommen – nach erstem Start prüfen.
- 09.12.2026: GitHub-Actions-Freiminuten für Dezember verbraucht (Mac-Läufer zählen ×10; jeder Push auf den PR-Branch startete zusätzlich 5 Upstream-Abläufe). Bis 01.01.2027 mit Freigabe lokal gebaut: Server `docker build -t overtchat-feri-app:0.38.0-de-8 .`, Mac-App `npm run package:mac -w apps/desktop -- --arm64` (Node 22). Läuft: Server 0.38.0-de-8 (Sicherungen `stack.env.vor-de-8`, `/app/data/chat.vor-de-8.db`).
- Regel: Korrekturen nur lokal sammeln; pushen/bauen/einspielen gebündelt erst auf Feridun's Zeichen.
- 09.12.2026: Bildmodelle (MLX mit vision_config) starten über mlx-vlm 0.8.4 (Port 5098, wartet auf /health model_ready); im venv installiert. llama.cpp bewusst nicht installiert (GGUF läuft daher nicht).
- Signatur: eigenes Zertifikat „OvertChat Feri Lokal“ im Anmelde-Schlüsselbund (Hash AB3FBE4D2A5AA0F881BD90A24691BF09F8B31AA6). Nach lokalem Bau: `codesign --force --deep -s AB3FBE4D2A5AA0F881BD90A24691BF09F8B31AA6 "apps/desktop/release/mac-arm64/OvertChat Feri.app"`. Damit fragt der Schlüsselbund nicht mehr nach jedem Bau.

## Agenten/Team neu (09.12.2026, lokal, noch nicht gebaut)
- Läuft ohne Host Connector: der lokale KI-Dienst (`scripts/feri/local-ai/server.py`, `/api/team/start|stop`, `/api/team/runs`) startet die CLIs direkt: Claude Code (`-p`, acceptEdits + WebSearch/WebFetch), Codex (`exec -s workspace-write`), Gemini/Antigravity (`agy -p`), Hermes (`-z`), lokales Modell (über ensure_runtime) und OpenRouter (Schlüssel fügt die Web-Route serverseitig ein).
- Agenten-Seite ist ein laufender Chat (Verlauf in `~/.local/share/overtchat/local-ai/team-chats.json`, frühere Verläufe wählbar, Nachfragen behalten den Zusammenhang über den mitgeschickten Verlauf).
- Team = Hierarchie: der Nutzer spricht nur mit dem Leiter; der Leiter entscheidet selbst, ob er allein antwortet oder Teilaufgaben an Helfer gibt; Helfer berichten nur dem Leiter (im Chat zugeklappt). Einzeln: jeder Eingeschaltete antwortet direkt.
- Ordner optional: ohne Wahl automatisch `~/Desktop/Claude/OvertChat-Team/<Datum Uhrzeit>`.
- Team-Seite `apps/web/components/feri/TeamView.tsx` mit Fortschritt-Karte (Status je Agent, Ausgabe aufklappbar, Ergebnis als Markdown, Stoppen, Ordner öffnen).
- Getestet: Claude, Codex, Gemini einzeln und als Team, lokales Modell. Hermes scheitert am Nous-Guthaben (Kontoproblem, wird als Fehler gezeigt). OpenRouter erst nach Einspielen testbar.
- Eingespielt 09.12.2026: Server `overtchat-feri-app:0.38.0-de-9` (Sicherungen `stack.env.vor-de-9`, `/app/data/chat.vor-de-9.db`). Mac-App gebaut, signiert, als `OvertChat-Feri-Mac.zip` im Projektordner (nicht im Git).
- 09.12.2026 aufgeräumt: alte Docker-Abbilder (de bis de-7, aktuell, apkbuilder, Upstream-ghcr) und Bauspeicher gelöscht; bleiben de-9 (läuft) und de-8 (Rückfall). ~/.local/share/overtchat bleibt dort (App-Pfade fest).
- 09.12.2026: Server `0.38.0-de-10` eingespielt (Sicherungen `stack.env.vor-de-10`, `/app/data/chat.vor-de-10.db`). Agenten-Chat mit Diktieren, Vorlesen und Token je Agent (oben + je Antwort; Kosten nur OpenRouter).
- WICHTIG: Die Mac-App bringt die Web-Oberfläche selbst mit (`out/renderer` im app.asar). Oberflächen-Änderungen brauchen deshalb immer auch einen neuen Mac-App-Bau, nicht nur ein neues Server-Image.
- Mac-App-Bau: Der Schreibtisch liegt in iCloud (File Provider) und hängt Zusatzattribute an → codesign bricht ab („detritus not allowed“). Lösung: `npm run build -w apps/desktop`, dann `npx electron-builder --mac dir … --config.directories.output=<Temp-Ordner außerhalb Desktop>`, danach mit dem eigenen Zertifikat signieren und die ZIP nach `overtchat-feri/OvertChat-Feri-Mac.zip` legen.
- Agenten-Chat hat jetzt alles vom normalen Chat: Anhänge (+, Einfügen, Hineinziehen; Bilder gehen an Claude/Codex/Gemini als Datei, an lokale/OpenRouter-Modelle als Bild), Denken-Stufen (je CLI: --effort / model_reasoning_effort / --reasoning / OpenRouter reasoning), Kopieren, Vorlesen, Diktieren, Token je Agent.
- Sprachdienst (speech/apple/server.py): Parakeet wird erst beim Diktieren geladen und nach 2 Min Ruhe entladen (vorher 4 GB Grafikspeicher dauerhaft, jetzt ~60 MB im Leerlauf) – wie Jan (load-on-startup = false). Dienste starten mit der App und enden mit ihr.

## CoreML-Diktat (09.12.2026)
- Der Mac-Build enthält einen eigenen Swift-Helfer mit FluidAudio 0.9.0 und den vorhandenen CoreML-Modellen von Parakeet TDT 0.6B v3 aus Jan Deutsch. CoreML verwendet CPU und Neural Engine, der Vorverarbeitungsschritt nur die CPU.
- Die Mac-App startet die gebündelte Version von `speech/apple/server.py` mit der vorhandenen Python-Umgebung und Dienstkonfiguration. Der Helfer lädt beim ersten Diktat und wird nach rund zwei Minuten Leerlauf oder beim Beenden des Sprachdienstes geschlossen. Phonon mit Anton läuft über den bestehenden Pfad.
- Lokaler Build für Apple Silicon ab macOS 14 mit `bash scripts/feri/package-mac-coreml.sh <temporärer Ordner außerhalb des Schreibtischs>`. `OVERTCHAT_PARAKEET_MODEL_DIR` kann einen abweichenden Modellpfad angeben. `OVERTCHAT_ELECTRON_DIST` kann auf den Ordner mit der lokalen, passenden Electron-ZIP zeigen.
- Test auf diesem Mac: deutsches Testdiktat wortgetreu, Phonon-WAV erfolgreich, acht Sprachdiensttests grün. Desktop-Typprüfung und Build grün. Die Desktop-Tests mit Loopback-Server konnten hier nicht binden.
- Speicher des Swift-Helfers in dieser Sitzung über `proc_pid_rusage` gemessen: bis zu 2,44 GB im Testdiktat, 1,99 GB unmittelbar danach. `vmmap` konnte auf den Prozess nicht zugreifen. Die tatsächliche Nutzung des Neural Engine ließ sich hier nicht verifizieren.
- Die angegebene Signaturidentität war nicht verfügbar. `OvertChat-Feri-Mac-CoreML-Test.zip` ist ad hoc signiert und geprüft. Die installierte App und der Sprachdienst im Benutzerordner wurden in dieser Sitzung nicht ersetzt.
- Der Test mit dem gebündelten Helfer bestätigte, dass der Prozess nach rund zwei Minuten ohne Diktat beendet wird.
- Vergleich im selben eingeschränkten Ausführungskontext mit identischer WAV und identischen Modelldateien: Jan nimmt eine JSON-Zeile mit `type: "transcribe"` und Base64 in `wav` an. Jan erreichte beim Ladeversuch 2,44 GB und meldete nach IOSurface-Zugriffsfehlern einen Ladefehler. Der OvertChat-Helfer erreichte 2,50 GB und erkannte den Testsatz. Ein erfolgreicher Jan-Referenzlauf unter denselben Bedingungen fehlt. Die erwarteten 30 MB und die Nutzung des Neural Engine bleiben offen.

## Mac-App ohne Docker (09.12.2026)
- Der lokale Build enthält Next.js Standalone, die SQLite-Migrationen und ein eigenes Node 22 mit den zugehörigen Bibliotheken. Das Paket prüft beim Bau, dass `better-sqlite3` unter diesem Node läuft. Schriftdateien und das bestehende App-Symbol liegen lokal vor, daher kann der Web-Build ohne Google Fonts laufen.
- Electron startet den Server auf `127.0.0.1:14718` und beendet ihn über die Prozess-Pipe. Die App startet ohne Eingabe eines Passworts mit dem einzigen aktiven Administrator aus der übernommenen Datenbank. Die Anmeldung und Adresse des lokalen Servers werden nur im Speicher gehalten. Die lokale App bietet keinen Cloudflare-Tunnel an und verwendet DuckDuckGo für die Websuche.
- Build der Webkomponente mit Node 22, `DATABASE_URL=:memory:`, einem reinen Build-Testwert für `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL=http://127.0.0.1:4717` und `npm run build -w apps/web -- --webpack`. Danach `OVERTCHAT_BUILD_LOCAL_BACKEND=1 bash scripts/feri/package-mac-coreml.sh <temporärer Ausgabeordner>`.
- `bash scripts/feri/import-local-chats.sh <neuer Sicherungsordner>` erstellt bei laufendem Docker eine SQLite-Onlinesicherung und übernimmt vorhandene Anhänge und Feri-Einstellungen. Die Sicherung wird geprüft. Für die App muss eine Arbeitskopie des Ordners als `~/Library/Application Support/overtchat-feri/local-data` vorliegen. Der Sicherungsordner bleibt als Ausgangskopie erhalten.
- Verifiziert: Next.js- und Desktop-Build, SQLite aus dem eingebetteten Node, zwölf Authentifizierungstests einschließlich der passwortlosen Anmeldung, Sicherungsprüfung mit Testdaten. In dieser Sitzung blockieren die macOS-Rechte sowohl den Docker-Socket als auch die Bindung an den lokalen Port. Der echte Chat-Import und der Start der lokalen Mac-App bleiben deshalb offen. Erst nach einem erfolgreichen vollständigen Test mit realen Daten Docker stoppen.
- `OvertChat-Feri-Mac-Offline-Test.zip` ist der ad hoc signierte Build mit lokalem Webserver und CoreML. Die endgültige ZIP mit dem vorgegebenen Zertifikat und die Installation bleiben offen, solange macOS die Signaturidentität hier nicht bereitstellt.
- Erneuter Live-Test: Der lokale HTTP-Port ist in der aktuellen Sitzung verfügbar. Der Anmeldeaufruf sendet JSON, damit Better Auth ihn über HTTP akzeptiert. Anmeldung, Chatliste mit Testdaten und das Beenden des Servers beim Schließen der Prozess-Pipe wurden am gebündelten Server geprüft. Der Docker-Socket bleibt gesperrt.
- Die Signaturidentität war in der späteren Sitzung verfügbar. `OvertChat-Feri-Mac.zip` ist mit der vorgegebenen Identität signiert, Codesign und ZIP-Prüfung waren erfolgreich. Die vorherige ZIP bleibt als Docker-Sicherung im Projektordner. Der erneute CoreML-Test erkannte den Satz bei 2,44 GB Spitzenwert. Der produktive Chat-Import und die Installation stehen weiter aus.

## Eigenständige Mac-App ohne vorherigen Import (09.12.2026)
- Die Mac-App legt beim ersten Öffnen eine SQLite-Datenbank im lokalen App-Datenordner an, falls dort noch keine existiert. Die private Startanfrage erstellt bei leerer Datenbank genau ein lokales Profil „Feri“ und öffnet die Chatoberfläche ohne Anmeldung. Ein vorhandenes lokales Profil bleibt erhalten. Der Start benötigt weder Docker noch einen Chat-Import.
- Im lokalen Mac-Build sind Abmelden, Serverwechsel und der Mobilzugriff im Kontomenü ausgeblendet. Der lokale Build startet keinen Tunnel und greift auch beim Öffnen nicht auf den Tunnel-Dienst zu. Das Mac-Paketskript bündelt den lokalen Server standardmäßig.
- Geprüft: 13 Authentifizierungstests und zwei echte Starts des gebündelten Servers mit neuem Datenordner. Die Chatliste war jeweils erreichbar, und der zweite Start verwendete das beim ersten Start erstellte Profil.
- Agentenmodus in der eigenständigen App: Der integrierte Server erreicht den Agentendienst auf `127.0.0.1:5095`. Der Desktop-Prozess reicht den Pfad zur vorhandenen lokalen Berechtigungsdatei weiter. Die Agenten-Verbindung braucht keine aus Docker übernommene Einstellung.
- Das Mac-ZIP wird ohne Resource Forks und erweiterte Attribute erstellt. Ein Entpacken mit deaktivierter Metadatenwiederherstellung darf keine AppleDouble-Dateien in das signierte App-Bundle einbringen.
- `Codex-mit-Programme-Zugriff.command` startet auf Wunsch eine separate lokale Codex-Sitzung im Projekt und beantragt beim Start Schreibzugriff auf `/Applications`. Das Skript installiert selbst keine App, ändert keine macOS-Rechte und lässt die Berechtigungen der aktuellen Sitzung unverändert.

## Modellwahl je Agent (15.12.2026)
- Der Knopf „… leitet“ im Eingabefeld der Agenten-Seite öffnet je beteiligtem Agenten Modell und Stärke. Claude: Aliase opus/sonnet/haiku/fable; Codex: `~/.codex/models_cache.json`; Antigravity: `agy models` (Stufe steckt im Modellnamen). Ohne Wahl gilt der CLI-Standard und der Denken-Knopf.
- Jede Antwort zeigt das Modell, soweit bekannt.
- Installation (15.12.2026): Der CI-Build enthält **nicht** `overtchat-local` und `overtchat-speech`. Nie das CI-ZIP direkt ersetzen: beide Ordner aus der installierten App in `Contents/Resources` übernehmen, mit „OvertChat Feri Lokal“ signieren, dann austauschen. Hilfsdienste startet die App selbst; ein verwaister `local-ai/server.py` auf 5095 blockiert den neuen.
- Agenten-Chats stehen links in der Seitenleiste (`TeamChatList.tsx`), Löschen mit Nachfrage über `/api/team/delete`; Arbeitsordner bleiben erhalten.

## Eine DMG für alles (15.12.2026)
- Die DMG enthält die App plus `Resources/overtchat-services` (dienste.tar.gz, VERSION, ORIGINAL_HOME, install.sh = `scripts/feri/installer/install-services.sh`, Skripte local-ai/mac-tools) und `Resources/chat-vorlage.db` (Kopie der Datenbank mit Chats, Modellen, Verbindungen, Schlüsseln).
- Erststart: `apps/desktop/src/main/bundled-services.ts` kopiert die Vorlage-DB (nur wenn keine DB existiert) und führt install.sh aus: entpackt nach `~/.local/share/overtchat` und `~/Library/LaunchAgents`, passt Pfade an, wenn der Benutzername abweicht. Ist `local-ai/server.py` schon da, werden nur die beiden Skripte aktualisiert.
- Die DMG enthält Schlüssel (OpenRouter, Hugging Face) und Chats: nicht weitergeben. KI-Modelle (`~/KI-Modelle`) und die Claude-Anmeldung sind nicht enthalten.
- Zusammensetzen lokal (kein Bauen): CI-ZIP + overtchat-local/overtchat-speech aus der installierten App + Payload, mit „OvertChat Feri Lokal“ signieren, per hdiutil als DMG packen.

## Aufräumen (15.12.2026)
- Kokoro, Torch und Docker-Standardadressen sind aus dem Mac-Teil entfernt: Sprachdienst kennt nur noch Phonon (TTS_MODELS), `speech/apple/requirements.*` ohne kokoro/torch/misaki/spacy (Lock von 2738 auf 1151 Zeilen), Standard-Adressen der Web-App sind `http://127.0.0.1:5093` (Sprache) und `:5095` (lokale KI); Umgebungsvariable `KOKORO_URL` heißt jetzt `TTS_URL`. CLI/Docker-Teile (`apps/cli`, `compose.yml`, `voice/`, Website) wurden nicht angefasst.
- feri-desktop.yml führt zusätzlich `speech:check`, die Web-Tests für Sprache/DB/Anmeldung/Feri und die Python-Tests des Sprachdienstes aus.


## Stand 16.12.2026 – Aufräumen, Live-Sprache, lokale Ordner-Tools & Agenten-UI
- Upstream-Altlasten entfernt (`apps/site`, `apps/cli`, Docker-Stack, `scripts/feri/apk-builder`, 15 Upstream-Workflows; `apps/mobile`, `feri-desktop.yml`, `feri-apk.yml` behalten).
- `LiveMatrixVoice.tsx` + `apps/web/public/feri/voice-worklet.js`: Umstellung auf `AudioWorkletNode`, nahtloses `nextStartTime`-Audio-Scheduling für Anton und Reinreden/Stoppen/Nachfragen-Queue auch während laufender Antworten (`onInterrupt` in `ChatArea.tsx` und `TeamView.tsx`).
- `apps/desktop/src/main/speech.ts`: Prozessgruppen-Cleanup mit `SIGKILL`-Fallback beim Beenden.
- `scripts/feri/local-ai/server.py`: Lokale Modelle (`lo`) und OpenRouter (`or`) erhalten im Agentenmodus Arbeitsordner-Kontext + Datei-Werkzeuge (`ordner_auflisten`, `datei_lesen`, `datei_schreiben`, `vorschau_zeigen`), streng auf den gewählten Ordner begrenzt. Alle 6 Agenten kennen das rechte Webbrowser-Panel (`browser-open` / ````html`-Vorschau).
- `apps/web/components/feri/TeamView.tsx`: „Agenten“-Auswahl öffnet im laufenden Chat jetzt fest angepinnt direkt unter der Kopfzeile (statt außerhalb des Scrollbereichs) und enthält rechts den Seiten-Browser-Knopf (`PanelRight` / `desktopBridge()?.toggleBrowser?.()`) wie im normalen Chat.
