# Programmieren im lokalen Team

## Projekt untersuchen

Wähle einen Projektordner und ausschließlich lokale Modelle. Schreibe zum Beispiel:

> /plan Zeige mir, wo die Wartezeit berechnet wird. Nenne Dateien, Zeilen und die betroffenen Tests.

Die Projektwerkzeuge bleiben dabei schreibgeschützt. Anhänge und externe Agenten sind bei diesem Befehl gesperrt. Die Übersicht erfasst bis zu 60 Dateien mit insgesamt 2 MiB und maximal 512 KiB je Datei. Sie listet Symbole auf oberster Ebene und direkte Importe für Python, JavaScript, TypeScript, JSX und TSX. Für größere Projekte einen Unterordner angeben. Die Syntaxprüfung erkennt beispielsweise fehlende Klammern. Sie ersetzt keine Typprüfung.

## Ändern und testen

> Korrigiere die Berechnung, zeige die Änderung und führe danach die Python-Tests aus. Bei einem Fehler prüfe die Ursache und korrigiere sie.

Wenn das Modell das Testwerkzeug aufruft, zeigt die App den Ordner und den genauen Befehl. Prüfe beides. Nur vertrauenswürdige Projekte freigeben. Die Tests führen Code auf deinem Mac aus und können lokale Dateien lesen. Der Testprozess erhält ein temporäres Home, eingeschränkte Schreibrechte und keinen Netzwerkzugang. Wenn macOS die erforderliche Sandbox nicht starten kann, gibt es keinen ungeschützten Ersatzlauf.

- Python nutzt die integrierte Python-Umgebung mit `-I -B -u -m unittest discover`. Projektspezifische Pakete sind dort eventuell nicht installiert.
- Node verwendet `node --test`. npm-Skripte, pytest und beliebige Shell-Eingaben sind nicht Teil dieser Funktion.
- Freigaben gelten einmal und verfallen nach drei Minuten. Ablehnen sperrt weitere Anfragen des jeweiligen Agenten für den Auftrag.
- Höchstens drei Testanfragen pro Auftrag, jeweils 90 Sekunden. Der Stoppknopf beendet auch den laufenden Test.
- Die letzten 6000 Bytes der Ausgabe und der Exitcode erscheinen im Teamchat. Prüfe die Testanzahl. Exitcode 0 allein belegt keine Testabdeckung.

## Grenzen

Die Modellantwort hängt von der Werkzeugunterstützung des gewählten Modells ab. Eine Änderungsvorschau muss vom Modell angefordert werden. Die Rücknahme im Werkzeugverlauf gilt nur für die letzte Änderung je vorhandener Datei in derselben Werkzeugschleife (bis zu acht Dateien). Vor größeren Änderungen einen Git-Commit oder eine Sicherung anlegen.
