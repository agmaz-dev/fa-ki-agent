# FA KI Agent (früher OvertChat Feri) – Projektstand

## Aktueller Mac-Betrieb

- Arbeite im freigegebenen Projektordner.
- Repository: `agmaz-dev/fa-ki-agent`, Hauptzweig `main`. Die Mac-DMG wird vom Workflow `feri-desktop.yml` gebaut, geprüft und veröffentlicht.
- Programm: `/Applications/FA KI Agent.app`. Der Commit steht in `Contents/Resources/FA-KI-Agent-Build`. Die gebündelten Ressourcen heißen `fa-ki-agent-local`, `fa-ki-agent-services`, `fa-ki-agent-omlx` und `fa-ki-agent-llama`.
- Laufzeitdaten: `~/.local/share/fa-ki-agent/` und `~/Library/Application Support/FA KI Agent/local-data/`. Modelle bleiben unter `~/KI-Modelle`. Persönliche Daten und Schlüssel gehören nicht ins öffentliche Repository oder in die DMG.
- Prüfungen mit Node 22 und npm: `npm run test -w apps/web --`, `npm run test -w apps/desktop --`, `npm run test -w packages/shared --`. Für Typen jeweils `npm run typecheck -w <Workspace> --`.
- Der lokale KI-Dienst hat Tests unter `scripts/feri/local-ai`. Der Sprachdienst hat Tests unter `speech/apple`. Der DMG-Check führt zusätzlich echte Mac-Werkzeug- und App-Tests aus. Der Mac-Build installiert das Testmodell nur im Prüfprofil.

Die folgenden Abschnitte halten historische Stände fest. Dort genannte App-Namen, Dateipfade und Build-Verfahren beziehen sich auf das jeweilige Datum.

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
- Lokaler KI-Dienst: scripts/feri/local-ai/server.py, läuft als LaunchAgent de.agmaz.overtchatferi.localai auf 127.0.0.1:5095 (Token in ~/.local/share/overtchat/local-ai/token). Docker erreicht ihn über host.docker.internal:5095; Token per FERI_LOCAL_AI_TOKEN oder /app/data/feri-settings.json {"localAi":{"token":…}}. GGUF läuft über das eingebaute llama.cpp (siehe unten).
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

## oMLX-Engine & Kontext bis 1M (18.12.2026, lokal, noch nicht gebaut)
- Engine-Wahl MLX/GGUF/oMLX in „Lokale Modelle“ wird in `~/.local/share/overtchat/local-ai/settings.json` (`engine`) gespeichert. oMLX: Anfragen gehen an `127.0.0.1:8000` mit dem API-Schlüssel aus `~/.omlx/settings.json`.
- Antwortlänge (Regler) und Kontext-Fenster: Stufen 4K, 8K, 16K, 32K, 128K, 256K, 512K, 1M (`CONTEXT_STEPS` in `server.py`, `TOKEN_STEPS` in `LocalModelsPanel.tsx`). Kontext „Auto“ = volle Modelllänge aus `config.json` (GGUF: 8K/32K nach RAM).
- Ursache des Abbruchs bei 32K: Die Chat-Datenbank hatte für alle lokalen Modelle `context_window = 32768`. Jetzt gleicht `apps/web/lib/feri/local-context.ts` das nach jeder Einstellungsänderung und beim Öffnen der Seite mit dem Dienst ab (`/api/models` liefert `contextLength`).
- oMLX bekommt das gewählte Fenster pro Modell über `PUT /admin/api/models/<id>/settings` (`max_context_window`, `null` = Modell-Maximum).
- Python-Tests: `~/.local/share/overtchat/local-ai/.venv/bin/python -m unittest discover -s scripts/feri/local-ai` (6 grün).
- Bau 18.12.2026 auf MacBook Pro M3 Max: offizielles Node 22.24.0 unter `~/.local/node22` (kein Homebrew), `npm ci`, Web-Build (--webpack), `package:mac --arm64`; overtchat-speech/-services/-voice und Node-Runtime aus der installierten App übernommen, neue Skripte hineinkopiert, ad hoc signiert. Typprüfung/Lint ok, 218 Web-Tests + 6 Python-Tests grün.
- Installiert; alte App unter `~/Applications-Sicherung/OvertChat Feri.vor-omlx-1M.app`. Nach dem Start stand der Kontext in der Datenbank bei Qwen4 35B auf 1.048.576 und bei Qwen3.8 27B auf 262.144.
- Offen: Push auf GitHub (zweite Etappe). Der Download von Jundot__Qwen3.8-Flash-Next wurde beim Installieren abgebrochen und muss neu gestartet werden.

## oMLX fest eingebaut (18.12.2026, installiert)
- Die oMLX-Engine (Apache 2.0: `omlx`, `omlx_web`, eigenes CPython 3.11 + MLX, ~1,3 GB) liegt in der App unter `Contents/Resources/overtchat-omlx`. oMLX.app wird nicht mehr gebraucht.
- `install.sh` schreibt den Pfad nach `~/.local/share/overtchat/local-ai/omlx-home`. Der lokale KI-Dienst startet die Engine selbst (`python -m omlx.cli serve --headless`, Port 5099, `--base-path ~/.local/share/overtchat/omlx`, eigener Schlüssel `omlx/api-key`), sobald ein Chat mit der Engine oMLX läuft. Sie wird beim Wechsel der Engine und beim Beenden der App gestoppt. Log: `local-ai/omlx.log`.
- Beim ersten Start werden `settings.json` und `model_settings.json` aus `~/.omlx` übernommen (Port, Host und Modellordner werden angepasst).
- Pro-Modell-Einstellungen (Knopf mit Reglersymbol in der Modellliste, nur bei Engine oMLX; `OmlxModelSettings.tsx`, API `/api/omlx/model-settings`): SSD-Auslagerung (MoE, 25/50/75 % im Arbeitsspeicher), TurboQuant (3/4/6/8 Bit), MTP, Denken und Denk-Budget. Gespeichert über `PUT /admin/api/models/<id>/settings`.
- Bauskript übernimmt die Engine aus `OVERTCHAT_OMLX_SOURCE`, sonst aus der installierten OvertChat-App, sonst aus oMLX.app.
- Geprüft: 9 Python-Tests, 218 Web-Tests, Typprüfung; echte Antwort des Qwen4 35B über die eingebaute Engine auf Port 5099 (17 s inkl. Laden). Sicherung der vorherigen App: `~/Applications-Sicherung/OvertChat Feri.vor-omlx-eingebaut.app`.

## E-Mail über die Mail-App (18.12.2026, installiert)
- Mac-Werkzeuge (`scripts/feri/mac-tools/server.py`) haben vier Werkzeuge: `mail_konten`, `mails_suchen` (Betreff/Absender, Konto, Postfach, ungelesen, Tage, Anzahl), `mail_lesen` (id „Konto|Postfach|Nummer“), `mail_entwurf` (öffnet einen Entwurf in Mail, sendet nie).
- Umsetzung per JavaScript for Automation (`osascript -l JavaScript`). Die Anfrage geht als JSON-Argument mit, es wird nichts in Skriptcode eingesetzt. Konten richtet der Nutzer in Mail/Internetaccounts ein, deshalb gibt es keine eigene Google- oder Microsoft-Anmeldung.
- Tests: `~/.local/share/overtchat/mac-tools/.venv/bin/python -m unittest discover -s scripts/feri/mac-tools` (4 grün). Live geprüft: Konten, Suche und Lesen mit dem iCloud-Konto (0,3–1,3 s). `mail_entwurf` wurde nicht live geöffnet.
- In die installierte App übernommen (`overtchat-services/mac-tools-server.py`, ad hoc neu signiert).

## Vorlesen mit Qwen3-TTS (19.12.2026, installiert)
- `speech/apple/server.py`: Vorlesen läuft über **Qwen3-TTS 12Hz 0.6B CustomVoice, 8 Bit (MLX)** (`mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit`, Apache 2.0) über `mlx-audio 0.6.12` im Streaming (Abschnitte von 0,4 s, Sprache German). Phonon/Anton bleibt als Rückfall, falls Qwen nicht lädt (`OVERTCHAT_TTS_ENGINE=phonon` erzwingt Phonon).
- Qwen3-TTS hat keine deutsche Stimme, die 9 Stimmen sind chinesisch, englisch, japanisch oder koreanisch. Standard ist „Sohee“ (von Feridun gewählt, Ryan als zweiter Favorit), änderbar über `OVERTCHAT_QWEN_TTS_SPEAKER`. Alle vier getesteten Stimmen wurden von Parakeet wortgetreu erkannt.
- Messung M3 Max: erstes Audio nach ~100 ms (der erste Satz nach dem Laden braucht ~2,8 s), ~1,1 s Rechenzeit für ~4,7 s Audio (Echtzeitfaktor ~0,23), Laden ~11 s.
- `mlx-audio` wurde in den Sprachdienst-venv installiert (mlx 0.32.2 → 0.33.0). Paketliste vorher: `~/.local/share/overtchat/apple-speech/pakete.vor-qwen3-tts.txt`, alter Server: `server.vor-qwen3-tts.py`. Modell in `~/.local/share/overtchat/apple-speech/models/hub/`.
- Tests: 10 grün (`.venv/bin/python -m unittest test_server` in speech/apple). In die installierte App kopiert (`overtchat-speech/server.py`, ad hoc signiert).
- Offen: Die DMG/das Bauskript installiert `mlx-audio` und das Modell noch nicht automatisch.

## Abkürzungen beim Vorlesen (19.12.2026, gebaut und installiert)
- „z. B.“, „d. h.“, „bzw.“, „usw.“, „ca.“, „Nr.“ usw. (33 Stück) werden vor dem Sprechen ausgeschrieben, auch ohne Leerzeichen („z.B.“) und am Satzanfang groß. Python: `expand_abbreviations` in `speech/apple/server.py` (gilt für Vorlese-Knopf und Live-Gespräch). Web: `apps/web/lib/feri/speech-text.ts` (`expandAbbreviations`, `takeCompleteSentences`), eingebunden in `LiveMatrixVoice.tsx`.
- Live-Gespräch: Ein Satz endet nur noch bei Satzzeichen mit folgendem Leerzeichen. Endet der Puffer auf ein kurzes Wort mit Punkt (z. B. „z.“), wartet er auf den nächsten Teil. Vorher wurde „z.“ als eigener Satz abgeschickt.
- Tests: 5 Vitest (`lib/feri/speech-text.test.ts`), 12 Python (speech/apple). Live geprüft mit Sohee, Parakeet erkannte „zum Beispiel … das heißt … circa … beziehungsweise … und so weiter“.
- Neu gebaut (Web + Desktop) und installiert, VERSION `<hash>-tts3`. Sicherung: `~/Applications-Sicherung/OvertChat Feri.vor-tts-abk.app`.
- Im damaligen Stand meldete der Linter fünf Ref-Zugriffe während des Renderns.

## Live-Gespräch: Ton stückweise (19.12.2026, gebaut und installiert)
- `LiveMatrixVoice.tsx` holt jeden Satz als rohes PCM (`response_format: "pcm"`, 24 kHz, 16 Bit) und spielt jedes Netzstück sofort ab (`pcm16ToFloat`, nahtlos über `nextPlayTimeRef`). Vorher wartete die App auf die ganze MP3 pro Satz.
- Der erste Teil einer Antwort geht schon beim ersten Komma, Semikolon, Doppelpunkt oder Gedankenstrich nach mindestens 24 Zeichen raus (`takeFirstClause`).
- Nur der nächste Satz wird vorab angefragt, nicht alle. Vorher konnten mehr als 8 gleichzeitige Anfragen am Limit des Sprachdienstes (503) scheitern, und Sätze fielen weg.
- Messung: Bei einem langen Satz kam der erste Ton nach 0,12 s statt nach 2,86 s.
- Tests: 38 (lib/feri, lib/speech). Neu gebaut und installiert, VERSION `<hash>-tts4`. Sicherung: `~/Applications-Sicherung/OvertChat Feri.vor-tts-stream.app`.
- Nachtrag 19.12.2026: In der ersten Stream-Version sprach Sohee teils Fantasiesprache. Ursache: Qwen3-TTS läuft bei sehr kurzen Texten („Ja.“, „Gern!“) ohne Begrenzung davon, im Test einmal 655 s Audio. Fix im Sprachdienst: `max_tokens = qwen_token_limit(text)` (≥ 30, sonst 1,8 je Zeichen + 12). Danach bleiben kurze Texte ≤ 2,4 s, lange Sätze sind vollständig, der erste Ton kommt nach 0,1 s. Einzelne Wörter klingen bei Qwen weiterhin unsauber („Gern!“ → „Gun“). Installiert: tts4 mit neuem `overtchat-speech/server.py`. Die Zwischenversion `tts3` bleibt unter `~/Applications-Sicherung/OvertChat Feri.vor-tts-stream.app`.

## Bilder sichtbar und Ansage bei Werkzeugen (19.12.2026, gebaut und installiert)
- Bilder aus Werkzeug-Ergebnissen (zum Beispiel Hugging Face Z-Image) stehen jetzt direkt in der Antwort unter dem Werkzeug-Schritt (`answerImages` in `apps/web/lib/feri/tool-images.ts`, `MessageBubble.tsx`). Ein Klick lädt sie herunter. Bildschirmfotos der Mac-Browser-Werkzeuge (`mcp__Mac__…`) bleiben im aufklappbaren Schritt. Vorher waren auch erzeugte Bilder nur dort zu sehen.
- Live-Gespräch: Startet ein Werkzeug, sagt die Stimme einmal pro Aufruf „Moment, ich erstelle das Bild.“ / „… schaue in deine Mails.“ / „… schaue kurz nach.“ / „… kümmere mich darum.“ (`toolNotice`; `runningToolOf` in `ChatArea.tsx`, Prop `runningTool` in `LiveMatrixVoice.tsx`).
- Tests: 2.633 Web-Tests grün (davon neu `lib/feri/tool-images.test.ts`). Installiert als VERSION `<hash>-tts5`. Sicherung: `~/Applications-Sicherung/OvertChat Feri.vor-bilder-ansage.app`.
- Gelernt: Hörbare Tests nie laufen lassen, während Feridun das Live-Gespräch nutzt. Das Mikrofon nimmt sie als seine Worte auf.

## Neuer Name „FA KI Agent“ (19.12.2026, gebaut und installiert)
- App und Projekt heißen jetzt **FA KI Agent**. GitHub-Repo umbenannt in `agmaz-dev/fa-ki-agent` (öffentlich, alte Adresse leitet weiter), Remote `origin` zeigt auf die neue Adresse. Alte Releases und Tags (desktop/server/apk-aktuell) auf GitHub gelöscht.
- Sichtbarer Name überall ersetzt: `productName`, `app.setName`, Fenster-/Seitentitel, Manifest, Kontomenü, Handy-App (`app.json`), Workflows, Skripte, alle deutschen Texte (`OvertChat` → `FA KI Agent`, Zusammensetzungen `FA-KI-Agent-…`). Englische Texte und Upstream-Kommentare blieben.
- Bewusst unverändert, damit Chats, Schlüssel und Dienste bleiben: App-Kennung `de.agmaz.overtchatferi`, Datenordner `~/Library/Application Support/overtchat-feri`, `~/.local/share/overtchat`, Ordnernamen `overtchat-*` in der App, Team-Ordner `~/Desktop/Claude/OvertChat-Team`.
- Installiert als `/Applications/FA KI Agent.app`, VERSION `<hash>-fa1`. `local-ai/omlx-home` zeigt auf den neuen Pfad. Sicherung: `~/Applications-Sicherung/OvertChat Feri.vor-umbenennung.app`.
- Tests: Web 2.633, Mobile 494, Shared 67, Desktop 38, Python local-ai/mac-tools grün, Typprüfung 8/8.
- Offen: Der lokale Projektordner heißt noch `Overchat Feri`.

## Phonon/Anton komplett entfernt (19.12.2026, gebaut und installiert)
- Sprachdienst kennt nur noch Qwen3-TTS (`TTS_MODEL = "qwen3"`, Stimme `sohee`), kein Rückfall mehr. Lädt Qwen nicht, startet Vorlesen nicht (Fehler im `speech.log`).
- Entfernt: Phonon-Zweig in `speech/apple/server.py`, Phonon-Kopie und -Erkennung im Installer (Fähigkeiten jetzt immer `["tts", "stt"]`), `OVERTCHAT_PHONON_DIR` im Bauskript, alle Texte/Tests/Standardwerte `phonon`/`anton` → `qwen3`/`sohee`.
- Auf dem Mac gelöscht: `~/.local/share/overtchat/apple-speech/phonon` (ptts, Modell, anton.safetensors) sowie `server.vor-qwen3-tts.py`, `pakete.vor-qwen3-tts.txt`. Datenbank: `server_capabilities` tts auf `qwen3`/`sohee` (Sicherung im Arbeitsordner der Sitzung).
- „phonon“ steht nur noch in den fremden Bibliotheken `mlx_audio`/`transformers` (Modellliste), das gehört zu Qwen3-TTS.
- Regel: Beim Ersetzen das Alte sofort restlos entfernen.
- Installiert als VERSION `<hash>-fa2`.

## Altes Live-Sprachsystem und Original-Reste entfernt (19.12.2026, gebaut und installiert)
- Das Original-„Realtime Voice“ (Docker-Engine speech-to-speech auf Port 8765, Knopf mit Tonbalken im Senden-Platz, 832 MB) wurde nie benutzt (0 Sitzungen) und ist komplett raus: `RealtimeVoiceSession`, `/api/voice/*`, `/api/internal/voice/*`, `lib/voice/*`, `packages/voice-client`, Fähigkeit `voice` in `/api/capabilities` und `/api/server-capabilities`, Voice-Teile der Handy-App (inkl. `modules/two-way-audio`), Ordner `voice/` und `scripts/feri/voice/`, Installer-/Bauskript-Teile, LaunchAgent `de.agmaz.overtchatferi.voice`, `~/.local/share/overtchat/voice`. Tabelle `voice_sessions` per Migration `0039_drop_voice_sessions` gelöscht.
- Bleibt: das eigene Live-Gespräch mit Avatar (`LiveMatrixVoice`, Sohee). Der Schalter „Live-Gespräch“ in Einstellungen → Dienste steuert jetzt diesen Knopf.
- Ungenutzte Voice-Texte in allen Sprachen entfernt. `apps/desktop/src/renderer/process-env.d.ts` deklariert `process.env` für den Renderer (kam vorher über das alte System).
- Original-Doku (`docs/deploy|development|release|comparison|readme-media.md`, `.github/assets`, `apps/web/media`, Media-Skripte) gelöscht, README neu auf Deutsch. Versehentlich eingecheckte `apps/web/node_modules` (1.497 Dateien) aus Git entfernt.
- Auf dem Mac gelöscht: Docker-Reste in `~/.local/share/overtchat` (compose.yml, searxng, preview), `server.py.kokoro-original`, alte `server.py.vor-*`-Kopien, alte Bauordner.
- Tests: Web 2.576, Mobile 461, Shared 67, Desktop 38, Typprüfung 7/7. Installiert als VERSION `<hash>-fa3`.
- Offen: siehe „Upstream-Agentensystem entfernt“.

## GGUF fest eingebaut (19.12.2026, lokal, Bau folgt)
- llama.cpp **b13492** (offizielles Release ggml-org, MIT, sha256 `e62d9049…78b2e`) liegt in der App unter `Contents/Resources/overtchat-llama` (nur `llama-server` + Bibliotheken, ~34 MB). Kein `brew install llama.cpp` mehr nötig, auch nicht bei Freunden.
- Bauskript lädt genau diese Version und prüft die Prüfsumme. `install.sh` schreibt den Pfad nach `~/.local/share/overtchat/local-ai/llama-home`; `llama_server_path()` in `server.py` nimmt diesen, sonst einen `llama-server` im PATH.
- Geprüft mit `Qwen3-0.6B-Q4_0.gguf`: direkt ~280 Token/s (Metal) und über den lokalen KI-Dienst. Testmodell danach gelöscht. Python-Tests local-ai grün.

## Upstream-Agentensystem und Entwickler-Reste entfernt (19.12.2026, lokal, Bau folgt)
- Das Original-Agentensystem über den „Host Connector“ wurde nie benutzt (alle Tabellen leer) und ist raus: `apps/connector`, `packages/agent-bridge`, `packages/agent-runtime`, `components/agents`, `lib/agents`, `/api/agent-*`, `/api/host-connectors`, Seite Einstellungen → Verbindungen, Terminal-Relay (Port 14717, Paket `ws`), Agenten-Benachrichtigungen, alte Agenten-Seiten der Handy-App (Schublade jetzt nur Chats), Texte in allen Sprachen. Tabellen per Migration `0040_drop_agent_connector` gelöscht.
- Bleibt: eigene Agenten-Seite (`TeamView`, `TeamChatList`, Dienst `local-ai`) und der Umschalter Chat/Agenten (`lib/feri/sidebarMode.ts`).
- Ebenfalls raus: CLI-Verwaltungsschnittstelle `/api/internal/management/*` (für das gelöschte `overtchat`-Programm), `scripts/dev.mjs` (Docker + Connector), `scripts/install-connector.sh`, `.env.example`, 40 Upstream-Skripte in `.github/scripts` (nur `check-mobile-push` und `check-single-instance-deps` bleiben), `AGENTS.md`-Hinweise auf den neuen Stand gebracht.
- Tests: Web 2.001, Mobile 298, Shared 50, Desktop 38, Python grün, Typprüfung 4/4. Bekannt und älter: ein Test in `check-mobile-push.test.mjs` (Android-Archiv) und 7 Lint-Fehler in `LiveMatrixVoice`/`MatrixVoiceAvatar`/`FinetuningPanel`.

## Sprachdienst verkleinert (19.12.2026, auf dem Mac umgesetzt)
- `~/.local/share/overtchat/apple-speech` von 5,1 GB auf ~2,5 GB: Kokoro-Modell und seine geteilten Dateien (`models/hub/blobs`, 340 MB) sowie das ungenutzte Parakeet-MLX-Modell (896 MB) gelöscht. Das Diktat läuft über die CoreML-Version in der App.
- Python-Umgebung von 2,0 GB auf 0,6 GB: 80 Pakete entfernt, die nur Kokoro/misaki/parakeet-mlx brauchten (torch, spacy, japanische/chinesische Wörterbücher, librosa, numba usw.). `parakeet-mlx` aus `requirements.in` entfernt, `mlx` 0.33.0, `av` 18.1.1 (18.1.0 zurückgezogen). `requirements.lock` neu erzeugt und auf die geprüften Versionen festgelegt (51 Pakete, `MACOSX_DEPLOYMENT_TARGET=15.0`, weil mlx 0.33 Wheels erst ab macOS 15 hat).
- Geprüft: Sohee spricht (WAV und MP3), Parakeet erkennt die Sätze wortgetreu, Sprachdienst-Tests grün.

## Letzte Original-Reste entfernt (19.12.2026, gebaut und installiert)
- Desktop: Update-System des Originals (electron-updater, updates.overtchat.com, Menüpunkt „Nach Updates suchen“), Server-Verbindungsbildschirm und „Server wechseln“, Anmeldung über Browser, Suche nach Servern im Netz, Hilfe-Menü mit Original-Links, Windows-/Linux-Bauteile (Configs, Fensterknöpfe, Startcode) und die Dock-Zahl des alten Agentensystems entfernt. Die App verbindet sich nur noch mit ihrem eigenen lokalen Server.
- Web: Update-Hinweis und -Dialog (`/api/app-update`, `overtchat update`/Compose-Befehle), Handy-App-Dialog mit Store-Links, Links auf overtchat.com (Versionshinweise, Datenschutz), `DesktopServer`, Instanz-Kennung und Management-Geheimnis der CLI, Redis-/Host-Connector-Einstellungen, Docker-Hinweise.
- Texte: „overtchat setup“-/Docker-Hinweise in en/fr/zh ersetzt („FA KI Agent neu installieren“), 22 ungenutzte Textgruppen in allen Sprachen gelöscht.
- Repo: Bau-Zwischendateien (`apps/web/.next/types`, `.turbo`-Log, `tsconfig.tsbuildinfo`), alte Sprachdateien `apps/web/public/voice`, `docs/vorschau` und `scripts/feri/import-local-chats.sh` (einmaliger Docker-Import) entfernt.
- Mac: alte App-Sicherungen (`~/Applications-Sicherung`, `.backup-20261218-omlx`), alter oMLX-Speicher `~/.omlx`, alte DMG mit Schlüsseln und Bauordner gelöscht (~14 GB frei).
- Tests: Web 1.991, Mobile 298, Shared 50, Desktop 10, Python grün, Typprüfung 4/4. Installiert als VERSION `<hash>-fa5`.

## Eigenes App-Symbol (19.12.2026, gebaut und installiert)
- Das „O“ des Originals ist ersetzt durch Feridun's FA-KI-Logo (F, K, A mit lila verlaufendem I auf dunklem Quadrat). Das Logo lag nur in 128 px vor und wurde dafür als Vektor in 1024 px nachgezeichnet.
- Dateien: `apps/desktop/build/icon.png` (Mac-App), `apps/web/public/faki-icon.png` (Browser-/Apple-Symbol über `lib/icon-font.ts`, vorher `overtchat-icon.png`), `apps/web/public/faki-logo.png` (Kontomenü/Seitenleiste, jetzt 256 px).
- Offen: Die Handy-App (`apps/mobile/assets`) hat noch die alten Symbole.
- Korrektur 19.12.2026: Die Nachzeichnung war falsch und ist ersetzt. Jetzt stecken Feridun's Original-Dateien unverändert drin: das App-Symbol `build-assets/icon.png` (1024 px) aus dem Repo `agmaz-dev/FA-KI-Desktop` (Commit 82ee3c0, „neues Logo“) als `apps/desktop/build/icon.png` und `apps/web/public/faki-icon.png`, dazu das ursprüngliche `faki-logo.png` (128 px) wieder unten in der App. Regel: Logos nie nachzeichnen, nur Originaldateien verwenden und vorher fragen.
- Korrektur 2 (19.12.2026): Auf Feridun's Wunsch überall nur noch das Logo aus `FA-KI-Desktop/build-assets/icon.png`. Auch das kleine Logo unten in der App (`faki-logo.png`) ist jetzt diese Datei, nur auf 256 px verkleinert. Das frühere kleine 128-px-Logo ist ersetzt.

## Zweite Stimme: Feridun's eigene Stimme (19.12.2026, gebaut und installiert)
- Vorlesen läuft jetzt über **Qwen3-TTS 12Hz 0.6B Base, 8 Bit** (`mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit`, Apache 2.0, ~1,9 GB) mit Stimmen-Klonen: Jede Stimme ist eine kurze Aufnahme `<id>.wav` plus `<id>.json` (`label`, `text` = was darin gesagt wird, optional `temperature`). Ein Modell für alle Stimmen, jede weitere Stimme kostet nur ein paar hundert KB.
- Sohee: Referenzaufnahme (10,6 s, mit dem alten CustomVoice-Modell erzeugt) liegt im Repo unter `speech/apple/voices/` und wird ins App-Paket kopiert (`overtchat-speech/voices`, Bauskript `package-mac-coreml.sh`).
- Eigene Stimme: aus Feridun's Aufnahme „Alt Schönefeld 18.m4a“ (zu Hause aufgenommen, Einverständnis gegeben), Ausschnitt 11,55–25,6 s **ungefiltert** (Filter klangen blechern/hallig), `temperature` 0,6 („ruhig“, von Feridun gewählt), fester Zufallswert 7. Liegt nur auf dem Mac in `~/.local/share/overtchat/apple-speech/voices/eigene.*`, nie ins Repo.
- Sprachdienst: `GET /v1/voices` listet die Stimmen, `voice` in `/v1/audio/speech` wählt, Unbekanntes spricht Sohee. Schalter in Einstellungen → Dienste → Sprache („Stimme“: Sohee / Eigene Stimme), gespeichert als `server_capabilities.voice` (tts) über `/api/feri/voices`; Vorlese-Knopf und Live-Gespräch nehmen diese Stimme.
- Altes CustomVoice-Modell (1,8 GB) auf Feridun's Wunsch gelöscht; Sprachdienst-Ordner jetzt 2,6 GB.
- Tests: Sprachdienst 16 grün, Web 79 (speech/feri/settings), Shared 50, Typprüfung 4/4. Installiert als VERSION `<hash>-fa9`. Beide Stimmen live geprüft (Parakeet erkennt die Sätze).
- Offen: Der Schalter in der Oberfläche wurde nicht per Klick getestet. Bei Neuinstallation lädt der Dienst das Base-Modell beim ersten Start aus dem Netz.

## Zahlen, Paragrafen und Zeichen richtig vorlesen (19.12.2026, gebaut und installiert)
- Neu: `speech/apple/german_speech.py` (`speakable`), wird vom Sprachdienst vor jedem Sprechen aufgerufen und ins App-Paket kopiert. Schreibt aus: Zahlen (1.250, 3,5, 2.500.000), Jahreszahlen (1985 → neunzehnhundert…), Datum (19.12.2026, 3. Oktober, ISO), Uhrzeiten und Zeitspannen (14:30, 9–17 Uhr), Geld (€, $, £, CHF, Cent), Prozent/Promille, Einheiten (km, kg, GB, °C, h, km/h …), Ordnungszahlen mit Endung nach Artikel („am 3.“ → „am dritten“, Aufzählungen „1.“ → „Erstens,“), „ein/eine/einer/einen“ vor Nomen nach Präposition, Brüche, Rechenzeichen, Bereiche, Minus, Telefonnummern (Ziffern), Versionsnummern, Rechtsverweise (§/§§, Abs., S. = Satz im Rechtszusammenhang sonst Seite, Art., lit., Hs., ff., i. V. m., Rn., SGB II mit römischen Zahlen), viele Abkürzungen, Zeichen (&, +, =, →, /, Markdown, Links).
- Abkürzung am Satzende behält den Punkt („inkl. MwSt.“).
- Live-Gespräch (`apps/web/lib/feri/speech-text.ts`): kein Satzende mehr nach „19.“, „2.“ usw., wenn Monat, Ordnungs-Nomen, Kleinwort oder Zahl folgt.
- Tests: Sprachdienst 18, Vitest speech-text 9. Installiert als VERSION `<hash>-fa10`.
- Eigene Stimme verbessert: Die Aufnahme hallte. Sie wurde einmalig lokal mit Resemble Enhance (MIT, Modell `ResembleAI/resemble-enhance` enhancer_stage2, Denoise + Enhance, nfe 64, lambd 0,9) bereinigt; Feridun wählte diese Fassung. Neue `~/.local/share/overtchat/apple-speech/voices/eigene.wav` (gleicher Ausschnitt und Text). Das Werkzeug wurde danach wieder gelöscht und gehört nicht zur App.

## oMLX-Cache einstellbar (19.12.2026, gebaut und installiert)
- Ursache der ~31 GB: Beim Einbau von oMLX (18.12.) wurde aus `~/.omlx` der SSD-Cache mit `ssd_cache_max_size = "auto"` (halber freier Platz) übernommen. Er speichert verarbeitete Chat-Blöcke nach Inhalt (nicht pro Chat), daher kein Löschen pro Chat möglich.
- Neu: Einstellungen → Lokale Modelle (nur Engine oMLX) „oMLX-Cache auf der Festplatte“: Aus / 10 / 20 / 30 / 40 / 50 GB, Standard 10 GB, zeigt die aktuelle Belegung. `local-ai/server.py`: `omlxCacheGb` in settings.json, `omlx_apply_cache_limit()` schreibt `cache.enabled`/`ssd_cache_max_size` in `omlx/settings.json`, stoppt oMLX und leert den Cache, wenn er größer als die Grenze ist; oMLX wirft danach die ältesten Blöcke selbst hinaus.
- Installiert als VERSION `<hash>-fa11`. Der Cache wird beim nächsten oMLX-Start bzw. bei Wahl im Schalter auf die Grenze gebracht.

## oMLX-Engine 0.8.7 (20.12.2026, nur Bauskript, Bau folgt)
- `scripts/feri/package-mac-coreml.sh`: `omlx_version` 0.8.5 → **0.8.7** (offizielles Release jundot/omlx, `oMLX-0.8.7-macos15-sequoia.dmg`, sha256 `ea8a5a989fe841f5c47d120a8bcadce81491608c598dfd7fcad0a96922bb1320`). Die LICENSE-Prüfsumme ist unverändert.
- Grund: NemoChonk Nano 95B A7B (Mistral 5 Nano, `model_type` `mistral_large5`) braucht oMLX ≥ 0.8.6; mit 0.8.5 meldet die Engine „Model type mistral_large5 not supported“.
- In der Schwester-App Office Kanzlei mit 0.8.7 gebaut und geprüft: Nemo lädt (53,4 GB) und antwortet mit ~44 Token/s auf dem M3 Max.
