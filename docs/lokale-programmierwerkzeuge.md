# Programmieren im lokalen Team

## Projekt untersuchen & Typprüfung

Wähle einen Projektordner und ausschließlich lokale Modelle. Schreibe zum Beispiel:

> /plan Zeige mir, wo die Wartezeit berechnet wird. Nenne Dateien, Zeilen und die betroffenen Tests.

Die Projektwerkzeuge bleiben dabei schreibgeschützt. Anhänge und externe Agenten sind bei diesem Befehl gesperrt.

Für **große Repositories (500–10.000+ Dateien)** stehen drei abgestimmte Analyse-Werkzeuge ohne 120-Dateien-Blindflug bereit:
- **`dateien_suchen` (im Team & im normalen Chat, auch offline):** schnelle Glob- und Dateinamensuche (`*.tsx`, `apps/**/*.ts`, `*auth*`) über bis zu 15.000 Dateien mit Seitennavigation (`ab`, `anzahl`).
- **`projekt_suchen`:** nutzt automatisch `rg` (ripgrep), wenn installiert (mit Python-Fallback bis 128 MiB), unterstützt Unterordner (`pfad`), Glob-Muster (`muster`) und Seitennavigation (`ab_treffer`, `anzahl`).
- **`projekt_uebersicht`:** kartiert bis zu **240 Dateien** (4 MiB, 512 KiB je Datei) direkt mit Symbolen und Importen und hängt bei größeren Repos automatisch eine **vollständige Unterordner-Zählung** aller weiteren Code-Dateien an (bis 10.000 Pfade), damit kein Modul unsichtbar bleibt.

Zusätzlich prüft `typen_pruefen` statisch und offline ohne Code-Ausführung:
- **TypeScript / JavaScript / JSX / TSX:** echte semantische Typprüfung über die mitgelieferte TypeScript-Compiler-API (`ts.createProgram` im reinen In-Memory-Host, sowie automatisches Upgrade auf den schreibgeschützten **TypeScript LanguageService** sobald `node_modules/` im Projekt vorhanden ist). Erkennt u. a. Typfehler (`TS2322`), falsche Argumente (`TS2345`/`TS2554`), unbekannte Eigenschaften (`TS2339`), defekte relative Importe (`TS2307`) und fehlende/falsche Typen aus `node_modules/**/*.d.ts` (Compiler-Plugins werden strikt ignoriert).
- **Python:** statische AST-Semantikanalyse für unbekannte Bezeichner (`PY_UNDEFINED`), fehlerhafte relative Projekt-Importe (`PY_IMPORT`), falsche Funktionsargumente (`PY_CALL`), ungültigen Kontrollfluss (`PY_CONTROL`) und doppelte Definitionen (`PY_DUPLICATE`).
- **Echte, warme LSP-Code-Intelligenz (`code_intelligenz`, im normalen Chat & im Team, auch offline):**
  - Aktionen: `status`, `diagnose`, `definition` (Gehe-zu-Definition), `referenzen` (alle projektweiten Verwendungen) und `info` (Hover-Signatur & Dokumentation) via `pfad` + `symbol` oder 1-basierter `zeile`/`spalte`.
  - **Persistente Hintergrund-Daemons (`--lsp-daemon` & JSON-RPC-Pool):** Sowohl der eingebaute TypeScript LanguageService (`source-map.cjs --lsp-daemon`, bis 400 Projektdateien, automatische Snapshot-Invalidierung bei Dateiänderungen) als auch externe JSON-RPC-LSPs (`pyright-langserver`, `basedpyright-langserver`, `pylsp`, `sourcekit-lsp`, `gopls`, `rust-analyzer` mit `didOpen`/`didChange`-Synchronisation) bleiben warm im Speicher (Folgeabfragen in ~20–60 ms) und beenden sich automatisch nach 10 Minuten Leerlauf (`LSP_IDLE_SECONDS = 600`) oder beim Dienst-Ende.
  - Für Python steht ohne installierten Server automatisch ein eingebauter AST-Fallback für Definitionen, Referenzen, Hover und Diagnosen bereit.

## Rollen, isolierte Git-Worktrees & parallele Bearbeitung

Für jeden eingeschalteten Agenten lässt sich im Team- oder Einzelmodus eine Fachrolle wählen. Die effektiven Rechte werden sowohl in der Auswahl als auch direkt in der Antwort sichtbar angezeigt und serverseitig erzwungen:

- **Standard (`auto`):** Lesen, Schreiben, Typprüfung, Vorschau (online) und freigegebene Tests (bei rein lokalen Teams).
- **Planung (`plan`):** Nur Lesen, Suche, Übersicht, Syntax- und Typprüfung. Kein Schreiben, keine Tests.
- **Entwicklung (`dev`):** Lesen, Schreiben, Ersetzen, Typprüfung und freigegebene Tests.
- **Design (`design`):** Lesen, Schreiben, Ersetzen, Typprüfung und Browser-Vorschau. Keine Tests.
- **Tests (`test`):** Lesen, Typprüfung, freigegebene Tests und Schreibrecht ausschließlich für Testdateien (`test_*.py`, `*_test.py`, `*.test.*`, `*.spec.*`, `tests/`, `__tests__/`).
- **Review (`review`):** Nur Lesen, Suche, Übersicht, Syntax- und Typprüfung. Kein Schreiben, keine Tests.

- **Echte isolierte Git-Worktrees (`scripts/feri/git_worktrees.py`):** Arbeiten 2 oder mehr schreibberechtigte Helfer parallel in einem Git-Repository, erhält jeder Helfer automatisch einen eigenen isolierten Git-Worktree unter `~/.local/share/fa-ki-agent/local-ai/worktrees/<runId>/` (inkl. Übernahme laufender ungesicherter Nutzer-Änderungen als Baseline und read-only Symlinks für `node_modules`/`.venv`). Nach Abschluss werden konfliktfreie Änderungen atomar zurück in den Projektordner übertragen und vollständig in der persistenten Diff-Historie protokolliert. Bearbeiten zwei Helfer dieselbe Datei unterschiedlich, wird nichts still überschrieben – stattdessen erhält der Leiter beide Diffs als expliziten `WORKTREE-KONFLIKT` zur sauberen Zusammenführung. Alle Worktrees werden im `finally`-Block automatisch entfernt und aufgeräumt.
- **Dateisperre als Fallback:** In Nicht-Git-Ordnern oder bei einzelnen Helfern verhindert weiterhin die Dateisperre pro Auftrag (`_fileClaims`) zusammen mit der SHA-256-Lesekontrolle Schreibkonflikte.

## Live-Aktivität & automatischer Endlosschleifen-Wächter

- **Aufklappbarer Live-Aktivitäts-Spalt (`TeamView`):** Während Leiter oder Helfer arbeiten, zeigt jede Karte in Echtzeit (Polling alle 750 ms) die ausgeführten Werkzeuge samt Dateipfad/Ergebnis, laufende Gedankengänge (`liveThink`) sowie gestreamte Ausgaben (`liveText`). Nach Abschluss faltet sich der Spalt kompakt zusammen und bleibt jederzeit einsehbar.
- **Automatischer Endlosschleifen-Wächter (`StreamLoopError`):** `_streamed_team_reply` erkennt wiederholte Denk- oder Textschleifen sowie ausufernde ungeschlossene `<think>`-Blöcke und zu lange Helfer-Einzelschritte (`150 s` bzw. ~16k Denkzeichen) frühzeitig, beendet den hängenden Stream sofort sauber und übergibt direkt mit ausdrücklichem Übernahmehinweis an den Leiter.
- **Lange 64–100-Schritt-Aufträge & Prefix-Cache-schonende Kompaktierung:** Das Standard-Schrittlimit liegt bei **64 Schritten** (konfigurierbar bis **100** über `maxSteps` in `.fa-ki-agent.json`). Überschreiten gesammelte Werkzeug-Ausgaben 64.000 Zeichen, kompaktiert `_compact_agent_messages` ältere Ausgaben einmalig im Stapel (letzte 6 Nachrichten bleiben unberührt), sodass oMLX-Prefix-Caches bei normalen Aufgaben zu 100 % warm bleiben und lange Refactorings stabil durchlaufen.

## Dauerhafte Änderungshistorie, Diff-Ansicht & Git-Schutz

Jede Dateiänderung eines Auftrags wird als Diff (`+`/`-` Zeilen) samt SHA-256-Prüfsummen und vorherigem Zustand persistent unter `~/.local/share/fa-ki-agent/local-ai/changes/<runId>.json` (Dateirechte `0600`) gespeichert – auch über Chatgrenzen und App-Neustarts hinweg.

- Direkt im Chatfenster erscheint pro Auftrag eine aufklappbare **Änderungskarte** mit farbigem Diff je Datei, Git-Branch/Status-Hinweis und Kennzeichnung, falls eine Datei schon vor dem Auftrag ungesicherte Git-Änderungen hatte.
- Jede Datei lässt sich einzeln oder gesammelt **übernehmen** (`accept`) oder **zurücknehmen** (`revert`).
- **Schutz fremder Änderungen:** Vor jeder Rücknahme prüft der Dienst die aktuelle SHA-256-Prüfsumme der Datei auf der Festplatte. Wurde die Datei nach dem Auftrag manuell oder durch ein anderes Werkzeug verändert, wird die Rücknahme blockiert und die fremde Änderung bleibt vollständig unberührt.

## Sichere Projekt-Shell & Projektregeln (Chat & Agenten)

Sowohl im **normalen Chat** (über die Mac-Werkzeuge `dateien_suchen`, `projekt_befehl`, `projekt_regeln` und `stelle_ersetzen` – auch im Offline-Modus) als auch im **Agenten-/Team-Modus** gilt dieselbe gemeinsame Regel-Engine (`scripts/feri/shell_policy.py`) mit optionaler Projektdatei **`.fa-ki-agent.json`**:

```json
{
  "shell": {
    "allow": ["npm run typecheck", "pytest"],
    "ask": ["npm test", "npm run build", "make", "git commit"],
    "deny": ["npm run deploy"]
  },
  "maxSteps": 64
}
```

- **Automatisch erlaubt (lesend, offline in `sandbox-exec`):** `git status`, `git diff`, `git log`, `git branch`, `git show`, `rg`, `grep`, `wc`, `ls`, `head`, `tail`, `cat`, `sort` (ohne `-o`), `uniq`, `cut` sowie sichere **einstufige lesende Ausgabe-Pipes** ohne Shell-Interpreter (z. B. `git log --oneline | head -n 20`, `rg foo | wc -l`; Filter-Allowlist: `head`, `tail`, `wc`, `grep`, `rg`, `sort`, `uniq`, `cut`).
- **Freigabepflichtig im Chat und im Team:** `npm test`, `npm run build`, `npm run typecheck`, `make`, `pytest`, `tsc --noEmit`, `vitest`, `cargo test`, `go test`, lokale Git-Schreibbefehle (`git add`, `git commit`, `git checkout`/`switch` ohne `--force`, `git stash` ohne `drop`/`clear`, `git merge`, `git cherry-pick`) sowie Paketinstallationen (`npm ci`, `npm install`, `pnpm add`, `yarn install`, `uv sync`) **nur bei aktiviertem Internet** und expliziter Nutzerfreigabe (Schreibzugriff bleibt in `sandbox-exec` strikt auf Projektordner + Temp begrenzt, `~/.local/share/fa-ki-agent` bleibt verborgen). Direkt im Chat- oder Teamfenster lässt sich jede Anfrage **Einmal ausführen**, **Für Projekt erlauben** (schreibt in `.fa-ki-agent.json`), **Ablehnen** oder **Immer sperren**.
- **Hart gesperrt (nicht überschreibbar):** Shell-Verkettungen (`;`, `&&`, `||`, mehrstufige Pipes, Pipes auf Shells/Schreibbefehle, `$(...)`, Umleitungen `>`/`<`), `sudo`, `rm`, `git push`, `git reset --hard`, `git clean`, `git checkout --force`, `git stash drop`, `npm publish`, `python -c`, `node -e` sowie gesperrte Einträge aus `shell.deny` (greift auch bei `befehl_ausfuehren` im normalen Chat).
- **Projektanweisungen:** Vorhandene `AGENTS.md` oder `CLAUDE.md` im Projektstamm werden automatisch eingelesen. Das Werkzeug-Schrittlimit liegt bei **64 Schritten** (konfigurierbar 12–100 via `maxSteps`).

## Ändern und testen

> Korrigiere die Berechnung, zeige die Änderung und führe danach die Python-Tests aus. Bei einem Fehler prüfe die Ursache und korrigiere sie.

Wenn das Modell das Testwerkzeug aufruft, zeigt die App den Ordner und den genauen Befehl. Prüfe beides. Nur vertrauenswürdige Projekte freigeben. Die Tests führen Code auf deinem Mac aus und können lokale Dateien lesen. Der Testprozess erhält ein temporäres Home, eingeschränkte Schreibrechte und keinen Netzwerkzugang. Wenn macOS die erforderliche Sandbox nicht starten kann, gibt es keinen ungeschützten Ersatzlauf.

- Python nutzt die integrierte Python-Umgebung mit `-I -B -u -m unittest discover`. Projektspezifische Pakete sind dort eventuell nicht installiert.
- Node verwendet `node --test`. npm-Skripte, pytest und beliebige Shell-Eingaben sind nicht Teil dieser Funktion.
- Freigaben gelten einmal und verfallen nach drei Minuten. Ablehnen sperrt weitere Anfragen des jeweiligen Agenten für den Auftrag.
- Höchstens drei Testanfragen pro Auftrag, jeweils 90 Sekunden. Der Stoppknopf beendet auch den laufenden Test.
- Die letzten 6000 Bytes der Ausgabe und der Exitcode erscheinen im Teamchat. Prüfe die Testanzahl. Exitcode 0 allein belegt keine Testabdeckung.

## Grenzen & Vergleichsprotokoll (OpenCode)

- Die Modellantwort hängt von der Werkzeugunterstützung des gewählten Modells ab.
- Ein direkter Messvergleich mit OpenCode am selben Modell und Projekt (große Datei, mehrere Dateien, Fehlerbehebung, Tests, Rücknahme, Offline-Betrieb mit Erfolg, Zeit, RAM und unbeabsichtigten Änderungen) setzt ein lokal installiertes `opencode` voraus und sollte erst nach Installation der gebauten Mac-DMG am Zielgerät mit gemessenen Werten dokumentiert werden.
