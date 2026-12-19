"""Turns written German into what a speaker says: numbers, dates, times, money, units, legal
references, abbreviations and symbols become words before the text reaches the voice model.

Qwen3-TTS reads digits and symbols badly ("1.250", "§ 5", "14:30"), so everything is spelled out
here. Pure Python, no dependencies, so it can be tested without the model."""
from __future__ import annotations

import re

# --- numbers ---------------------------------------------------------------------------------

_ONES = ["null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn",
         "elf", "zwölf", "dreizehn", "vierzehn", "fünfzehn", "sechzehn", "siebzehn", "achtzehn", "neunzehn"]
_TENS = ["", "", "zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig"]
_DIGITS = _ONES[:10]


def _below_100(n: int, final: bool) -> str:
    if n == 1:
        return "eins" if final else "ein"
    if n < 20:
        return _ONES[n]
    tens, ones = divmod(n, 10)
    return (("ein" if ones == 1 else _ONES[ones]) + "und" if ones else "") + _TENS[tens]


def _below_1000(n: int, final: bool) -> str:
    hundreds, rest = divmod(n, 100)
    head = (("ein" if hundreds == 1 else _ONES[hundreds]) + "hundert") if hundreds else ""
    return head + (_below_100(rest, final) if rest else "")


_SCALES = [(10**12, "Billion", "Billionen"), (10**9, "Milliarde", "Milliarden"), (10**6, "Million", "Millionen")]


def number_words(n: int, final: bool = True) -> str:
    """Cardinal number in words: 1250 -> "eintausendzweihundertfünfzig"."""
    if n < 0:
        return "minus " + number_words(-n, final)
    if n == 0:
        return "null"
    parts = []
    for value, one, many in _SCALES:
        count, n = divmod(n, value)
        if count:
            parts.append(("eine " + one) if count == 1 else f"{number_words(count, False)} {many}")
    words = ""
    thousands, rest = divmod(n, 1000)
    if thousands:
        words += ("ein" if thousands == 1 else _below_1000(thousands, False)) + "tausend"
    if rest:
        words += _below_1000(rest, final)
    if words:
        parts.append(words)
    return " ".join(parts)


def year_words(n: int) -> str:
    """Years 1100-1999 are said in hundreds: 1990 -> "neunzehnhundertneunzig"."""
    if 1100 <= n <= 1999:
        hundreds, rest = divmod(n, 100)
        return _ONES[hundreds] + "hundert" + (_below_100(rest, True) if rest else "")
    return number_words(n)


_ORDINAL_SMALL = {1: "erst", 3: "dritt", 7: "siebt", 8: "acht"}


def ordinal_words(n: int, ending: str = "e") -> str:
    """Ordinal: (3, "en") -> "dritten", (20, "er") -> "zwanzigster"."""
    rest = n % 100
    if rest == 0:
        stem = number_words(n) + "st"
    elif rest < 20:
        head = number_words(n - rest, False) if n - rest else ""
        stem = head + _ORDINAL_SMALL.get(rest, _ONES[rest] + "t")
    else:
        stem = number_words(n) + "st"
    return stem + ending


def digits_words(digits: str) -> str:
    return " ".join(_DIGITS[int(d)] for d in digits if d.isdigit())


def read_number(token: str, final: bool = True) -> str:
    """A written number as said: "1.250" / "1 250" -> tausend…, "3,5" -> "drei Komma fünf"."""
    token = token.strip()
    negative = token.startswith(("-", "−"))
    token = token.lstrip("-−")
    integer, _, fraction = token.partition(",")
    integer = re.sub(r"[.\s'’]", "", integer)
    if not integer:
        integer = "0"
    if len(integer) > 1 and integer.startswith("0") or len(integer) > 15:
        words = digits_words(integer)
    else:
        words = number_words(int(integer), final or bool(fraction))
    if fraction:
        words += " Komma " + digits_words(fraction)
    return ("minus " if negative else "") + words


# A number as written in German texts: 1.250.000 | 1 250 | 3,75 | 42
NUM = r"\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d{1,3}(?:[  ]\d{3})+(?:,\d+)?|\d+(?:,\d+)?"
_LEFT = r"(?<![\w.,])"
_RIGHT = r"(?![\w]|[.,]\d)"

# --- words around numbers --------------------------------------------------------------------

MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September",
          "Oktober", "November", "Dezember"]
_MONTH_SHORT = {"Jan": 1, "Feb": 2, "Mär": 3, "Apr": 4, "Jun": 6, "Jul": 7, "Aug": 8, "Sep": 9,
                "Sept": 9, "Okt": 10, "Nov": 11, "Dez": 12}

# Words after which an ordinal takes "-en" (dative/accusative/genitive) or "-e" (nominative).
_ORD_EN = {"den", "dem", "des", "am", "im", "zum", "zur", "vom", "beim", "einem", "einen", "eines",
           "einer", "seinem", "seinen", "ihrem", "ihren", "meinem", "meinen", "unserem", "unseren",
           "jedem", "jeden", "diesem", "diesen", "ab", "bis", "seit", "vor", "nach", "zwischen", "per"}
_ORD_E = {"der", "die", "das", "jeder", "jede", "jedes", "diese", "dieser", "dieses"}
_ORD_ER = {"ein", "sein", "mein", "dein", "ihr", "unser", "euer", "kein"}
_ORDINAL_NOUNS = {
    "Platz", "Stock", "Stockwerk", "Etage", "Klasse", "Mal", "Auflage", "Kapitel", "Liga", "Advent",
    "Geburtstag", "Jahrestag", "Jahrhundert", "Jahrtausend", "Weltkrieg", "Quartal", "Halbjahr",
    "Semester", "Runde", "Spieltag", "Woche", "Tag", "Monat", "Grad", "Generation", "Reihe", "Ordnung",
    "Person", "Version", "Stufe", "Instanz", "Lesung", "Sitzung", "Teil", "Akt", "Satz", "Absatz",
    "Buch", "Band", "Hälfte", "Wahl", "Preis", "Kind", "Ehe", "Bezirk", "Senat", "Strafsenat", "Zivilsenat",
}

_SINGLE_FEMININE = re.compile(r"(?:e|ung|heit|keit|schaft|ion|tät|ik|ur|ei|enz|anz|ie)$")
_NEUTER = re.compile(r"(?:chen|lein|ment|um|Jahr|Mal|Stück|Kind|Jahrzehnt|Jahrhundert|Jahrtausend|Wochenende|"
                     r"Prozent|Kilo|Haus|Auto|Buch|Land|Bild|Wort|Ziel|Spiel|Problem|Thema|Gerät|Glas|Paar|Mittel)$")
_DATIVE = {"mit", "nach", "seit", "von", "aus", "bei", "zu", "vor", "in", "an", "auf", "unter", "über",
           "binnen", "innerhalb", "außerhalb", "neben", "zwischen", "hinter", "gegenüber", "ab"}
_ACCUSATIVE = {"für", "um", "ohne", "gegen", "durch", "pro", "je", "alle", "jede", "jeden", "jedes"}
_TIME_NOUNS = {"Tag", "Monat", "Moment", "Augenblick", "Abend", "Morgen", "Vormittag", "Nachmittag"}


def gender_of(noun: str) -> str:
    if _NEUTER.search(noun):
        return "n"
    return "f" if _SINGLE_FEMININE.search(noun) else "m"


def one_article(previous: str, noun: str, gender: str | None = None) -> str:
    """The right form of "ein" for the number 1 before a noun: "nach 1 Woche" -> "einer"."""
    gender = gender or gender_of(noun)
    word = previous.lower()
    if word in _DATIVE:
        return "einer" if gender == "f" else "einem"
    if word in _ACCUSATIVE or (gender == "m" and noun in _TIME_NOUNS):
        return {"f": "eine", "m": "einen", "n": "ein"}[gender]
    return "eine" if gender == "f" else "ein"


def _ending_for(previous: str, default: str = "e") -> str:
    word = previous.lower()
    if word in _ORD_EN:
        return "en"
    if word in _ORD_E:
        return "e"
    if word in _ORD_ER:
        return "er"
    return default


def _previous_word(text: str, start: int) -> str:
    match = re.search(r"([\wÄÖÜäöüß]+)\W*$", text[:start])
    return match.group(1) if match else ""


# Units: symbol -> (singular, plural, feminine)
UNITS = [
    ("km/h", "Kilometer pro Stunde", "Kilometer pro Stunde", False),
    ("m/s", "Meter pro Sekunde", "Meter pro Sekunde", False),
    ("Mbit/s", "Megabit pro Sekunde", "Megabit pro Sekunde", False),
    ("km²", "Quadratkilometer", "Quadratkilometer", False), ("m²", "Quadratmeter", "Quadratmeter", False),
    ("qm", "Quadratmeter", "Quadratmeter", False), ("cm²", "Quadratzentimeter", "Quadratzentimeter", False),
    ("m³", "Kubikmeter", "Kubikmeter", False), ("°C", "Grad Celsius", "Grad Celsius", False),
    ("°F", "Grad Fahrenheit", "Grad Fahrenheit", False), ("kWh", "Kilowattstunde", "Kilowattstunden", True),
    ("mAh", "Milliamperestunde", "Milliamperestunden", True), ("kW", "Kilowatt", "Kilowatt", False),
    ("MW", "Megawatt", "Megawatt", False), ("km", "Kilometer", "Kilometer", False),
    ("cm", "Zentimeter", "Zentimeter", False), ("mm", "Millimeter", "Millimeter", False),
    ("kg", "Kilogramm", "Kilogramm", False), ("mg", "Milligramm", "Milligramm", False),
    ("ml", "Milliliter", "Milliliter", False), ("TB", "Terabyte", "Terabyte", False),
    ("GB", "Gigabyte", "Gigabyte", False), ("MB", "Megabyte", "Megabyte", False),
    ("KB", "Kilobyte", "Kilobyte", False), ("kB", "Kilobyte", "Kilobyte", False),
    ("GHz", "Gigahertz", "Gigahertz", False), ("MHz", "Megahertz", "Megahertz", False),
    ("Hz", "Hertz", "Hertz", False), ("PS", "PS", "PS", False), ("Std.", "Stunde", "Stunden", True),
    ("Min.", "Minute", "Minuten", True), ("Sek.", "Sekunde", "Sekunden", True), ("Tsd.", "tausend", "tausend", False),
    ("min", "Minute", "Minuten", True), ("ms", "Millisekunde", "Millisekunden", True),
    ("h", "Stunde", "Stunden", True), ("s", "Sekunde", "Sekunden", True), ("m", "Meter", "Meter", False),
    ("g", "Gramm", "Gramm", False), ("l", "Liter", "Liter", False), ("t", "Tonne", "Tonnen", True),
    ("W", "Watt", "Watt", False), ("V", "Volt", "Volt", False), ("°", "Grad", "Grad", False),
]

CURRENCIES = [
    (r"€|EUR|Euro", "Euro", "Cent"), (r"\$|USD|US-Dollar|Dollar", "Dollar", "Cent"),
    (r"£|GBP|Pfund", "Pfund", "Pence"), (r"CHF|Franken", "Franken", "Rappen"),
]

# Abbreviations spoken in full; also written without spaces ("z.B.").
ABBREVIATIONS = [
    ("i. V. m.", "in Verbindung mit"), ("u. v. m.", "und vieles mehr"), ("z. Zt.", "zurzeit"),
    ("z. B.", "zum Beispiel"), ("z. T.", "zum Teil"), ("d. h.", "das heißt"), ("u. a.", "unter anderem"),
    ("u. U.", "unter Umständen"), ("v. a.", "vor allem"), ("o. Ä.", "oder Ähnliches"), ("o. ä.", "oder ähnliches"),
    ("s. o.", "siehe oben"), ("s. u.", "siehe unten"), ("i. d. R.", "in der Regel"), ("m. E.", "meines Erachtens"),
    ("a. F.", "alte Fassung"), ("n. F.", "neue Fassung"), ("i. H. v.", "in Höhe von"), ("i. S. d.", "im Sinne des"),
    ("i. S. v.", "im Sinne von"), ("u. Ä.", "und Ähnliches"), ("z. H.", "zu Händen"), ("v. H.", "vom Hundert"),
    ("bzw.", "beziehungsweise"), ("usw.", "und so weiter"), ("etc.", "et cetera"), ("ca.", "circa"),
    ("evtl.", "eventuell"), ("ggf.", "gegebenenfalls"), ("inkl.", "inklusive"), ("zzgl.", "zuzüglich"),
    ("exkl.", "exklusive"), ("vgl.", "vergleiche"), ("sog.", "sogenannte"), ("bspw.", "beispielsweise"),
    ("Nr.", "Nummer"), ("Dr.", "Doktor"), ("Prof.", "Professor"), ("Str.", "Straße"), ("Tel.", "Telefon"),
    ("Mio.", "Millionen"), ("Mrd.", "Milliarden"), ("gem.", "gemäß"), ("Abs.", "Absatz"), ("Jh.", "Jahrhundert"),
    ("Rn.", "Randnummer"), ("Rz.", "Randziffer"), ("Az.", "Aktenzeichen"), ("Hs.", "Halbsatz"),
    ("Hbf.", "Hauptbahnhof"), ("MwSt.", "Mehrwertsteuer"), ("Mwst.", "Mehrwertsteuer"), ("geb.", "geboren"),
    ("gez.", "gezeichnet"), ("Hr.", "Herr"), ("Fr.", "Frau"), ("Anm.", "Anmerkung"), ("Bsp.", "Beispiel"),
    ("allg.", "allgemein"), ("max.", "maximal"), ("mind.", "mindestens"), ("zz.", "zurzeit"),
    ("ehem.", "ehemals"), ("bzgl.", "bezüglich"), ("insb.", "insbesondere"),
    ("St.", "Sankt"), ("Jhd.", "Jahrhundert"),
]


def _abbreviation_pattern(short: str) -> str:
    parts = [re.escape(p) for p in short.split(" ")]
    first = parts[0][0]
    if first.islower():
        parts[0] = f"[{first}{first.upper()}]" + parts[0][1:]
    return r"(?<![\wÄÖÜäöüß])" + r"\s*".join(parts)


_ABBREVIATION_PATTERNS = [(re.compile(_abbreviation_pattern(s)), f) for s, f in ABBREVIATIONS if s != f]


def expand_abbreviations(text: str) -> str:
    def replace(match, full):
        said = full[0].upper() + full[1:] if match.group(0)[0].isupper() else full
        # An abbreviation at the end of a sentence also ends the sentence: keep its full stop.
        if match.group(0).endswith(".") and re.match(r"\s*(?:$|\n|[A-ZÄÖÜ]\w*\s)", match.string[match.end():]) \
                and re.match(r"\s*(?:$|\n)", match.string[match.end():]):
            said += "."
        return said
    for pattern, full in _ABBREVIATION_PATTERNS:
        text = pattern.sub(lambda m, full=full: replace(m, full), text)
    return text


_ROMAN = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100}


def roman_value(text: str) -> int:
    total = 0
    for a, b in zip(text, text[1:] + " "):
        value = _ROMAN[a]
        total += -value if b != " " and _ROMAN[b] > value else value
    return total


# --- the steps -------------------------------------------------------------------------------

def _clean_markdown(text: str) -> str:
    text = re.sub(r"[\u00a0\u202f\u2009]", " ", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)  # [Text](Link) -> Text
    text = re.sub(r"https?://\S+", "", text)
    text = re.sub(r"(?m)^\s{0,3}#{1,6}\s*", "", text)
    text = re.sub(r"(?m)^\s*(?:[-*•]|>)\s+", "", text)
    text = re.sub(r"\*\*|__|`+|~~", "", text)
    text = re.sub(r"(?<!\w)\*(?!\s)|(?<!\s)\*(?!\w)", "", text)
    return text


def _legal(text: str) -> str:
    def paragraph(match):
        word = "Paragrafen" if match.group(1) == "§§" else "Paragraf"
        return f"{word} "
    text = re.sub(r"(§§?)\s*(?=\d)", paragraph, text)
    text = re.sub(r"(§§?)", lambda m: "Paragrafen" if m.group(1) == "§§" else "Paragraf", text)
    text = re.sub(r"\bArt\.\s*(?=\d)", "Artikel ", text)
    text = re.sub(r"\bArtt\.\s*(?=\d)", "Artikel ", text)
    text = re.sub(r"\blit\.\s*(?=[a-z]\b)", "Buchstabe ", text)
    text = re.sub(r"\bZiff\.\s*(?=\d)", "Ziffer ", text)
    text = re.sub(r"\bAlt\.\s*(?=\d)", "Alternative ", text)
    text = re.sub(r"\bKap\.\s*(?=\d)", "Kapitel ", text)
    text = re.sub(r"\bBd\.\s*(?=\d)", "Band ", text)
    text = re.sub(r"\bAufl\.", "Auflage", text)
    text = re.sub(r"(?<=\d)\s*ff\.", " fortfolgende", text)
    text = re.sub(r"(?<=\d)\s*f\.(?=\s|$)", " folgende", text)

    # "S. 1" after a legal reference is "Satz", otherwise "Seite".
    def s_dot(match):
        before = text_ref[max(0, match.start() - 40):match.start()]
        legal = re.search(r"Paragraf|Absatz|Artikel|Abs\b", before)
        return "Satz " if legal else "Seite "
    text_ref = text
    text = re.sub(r"\bS\.\s*(?=\d)", s_dot, text)
    text = re.sub(r"\bAnl\.\s*(?=\d)", "Anlage ", text)
    # Paragraph letters: "Paragraf 5a" -> "Paragraf fünf a"
    text = re.sub(r"(?<=\d)([a-h])\b", r" \1", text)

    # Roman numerals after law books and parts: SGB II, Teil III
    def roman(match):
        return f"{match.group(1)} {number_words(roman_value(match.group(2)))}"
    text = re.sub(r"\b(SGB|Teil|Kapitel|Band|Buch|Abschnitt|Titel|Anlage|Anhang|Stufe|Phase|Akt)\s+([IVXLC]{1,6})\b",
                  roman, text)
    return text


def _phone_numbers(text: str) -> str:
    def phone(match):
        raw = match.group(0)
        plus = raw.startswith("+")
        groups = [g for g in re.split(r"[\s/()-]+", raw.lstrip("+")) if g]
        return ("plus " if plus else "") + ", ".join(digits_words(g) for g in groups)
    return re.sub(r"(?<![\w.,])(?:\+\d{1,3}|\(?0\d{2,5}\)?)(?:[\s/-]?\(?\d{2,}\)?){1,4}(?![\w.,]\d)", phone, text)


def _dates(text: str) -> str:
    def date(day: int, month: int, year: str | None, start: int, source: str) -> str:
        ending = _ending_for(_previous_word(source, start), "er")
        words = f"{ordinal_words(day, ending)} {MONTHS[month - 1]}"
        if year:
            y = int(year)
            words += " " + (year_words(y) if len(year) == 4 else number_words(y))
        return words

    def iso(match):
        y, m, d = int(match.group(1)), int(match.group(2)), int(match.group(3))
        if not (1 <= m <= 12 and 1 <= d <= 31):
            return match.group(0)
        return date(d, m, match.group(1), match.start(), match.string)
    text = re.sub(r"(?<![\d.])(\d{4})-(\d{2})-(\d{2})(?![\d])", iso, text)

    def numeric(match):
        d, m = int(match.group(1)), int(match.group(2))
        if not (1 <= m <= 12 and 1 <= d <= 31):
            return match.group(0)
        return date(d, m, match.group(3), match.start(), match.string)
    text = re.sub(r"(?<![\d.,])(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(\d{4}|\d{2})(?![\d.,]\d))?(?!\d)", numeric, text)

    names = "|".join(MONTHS + [k + r"\." for k in _MONTH_SHORT] + list(_MONTH_SHORT))

    def named(match):
        name = match.group(2).rstrip(".")
        month = MONTHS.index(name) + 1 if name in MONTHS else _MONTH_SHORT[name]
        return date(int(match.group(1)), month, match.group(3), match.start(), match.string)
    text = re.sub(rf"(?<![\d.,])(\d{{1,2}})\.\s?({names})(?![\wäöü])(?:\s(\d{{4}})(?![\d.,]\d))?", named, text)

    # Month with year only: "Dezember 2026", "im Mai 1989"
    text = re.sub(rf"\b({'|'.join(MONTHS)})\s(\d{{4}})\b", lambda m: f"{m.group(1)} {year_words(int(m.group(2)))}", text)
    return text


def _years(text: str) -> str:
    text = re.sub(r"(?<![\d.,])(1[1-9]\d\d|20\d\d)er\b", lambda m: year_words(int(m.group(1))) + "er", text)
    text = re.sub(r"(?<![\d.,])(\d{2})er\b", lambda m: number_words(int(m.group(1))) + "er", text)
    text = re.sub(r"\b(Jahre?s?|Jahr|im|seit|anno|Anno|Baujahr|Jahrgang|von|bis|ab|um|Winter|Sommer|Frühjahr|Herbst)"
                  r"\s(1[1-9]\d\d)(?![\d.,]\d|\s?(?:€|%|Euro|Menschen|Personen|Mal|km|kg|Meter))",
                  lambda m: f"{m.group(1)} {year_words(int(m.group(2)))}", text)
    return text


def _time_words(hour: int, minute: int) -> str:
    words = ("ein" if hour == 1 else number_words(hour)) + " Uhr"
    return words + (f" {number_words(minute)}" if minute else "")


def _times(text: str) -> str:
    clock = r"([01]?\d|2[0-4])(?::|\.(?=\d\d\s?Uhr))([0-5]\d)(?:\s?Uhr)?(?![\d:])"
    single = r"([01]?\d|2[0-4])\s?Uhr\b"

    def one(h, m):
        return _time_words(int(h), int(m or 0))
    # ranges first: "9–17 Uhr", "14:30–16:00 Uhr"
    text = re.sub(rf"(?<![\d.,:])([01]?\d|2[0-4])(?::([0-5]\d))?\s?[–—-]\s?([01]?\d|2[0-4])(?::([0-5]\d))?\s?Uhr\b",
                  lambda m: f"{one(m.group(1), m.group(2))} bis {one(m.group(3), m.group(4))}", text)
    text = re.sub(rf"(?<![\d.,:])([01]?\d|2[0-4]):([0-5]\d)\s?[–—-]\s?([01]?\d|2[0-4]):([0-5]\d)(?![\d:])",
                  lambda m: f"{one(m.group(1), m.group(2))} bis {one(m.group(3), m.group(4))}", text)
    text = re.sub(rf"(?<![\d.,:]){clock}", lambda m: one(m.group(1), m.group(2)), text)
    text = re.sub(rf"(?<![\d.,:]){single}", lambda m: one(m.group(1), None), text)
    # ratios and scores: "3:1"
    text = re.sub(r"(?<![\d.,:])(\d+):(\d+)(?![\d:])", lambda m: f"{read_number(m.group(1))} zu {read_number(m.group(2))}", text)
    return text


def _money(text: str) -> str:
    scale = r"(?:\s(Tausend|Millionen|Million|Milliarden|Milliarde|Billionen))?"

    def amount(number: str, big: str | None, main: str, sub: str) -> str:
        integer, _, cents = number.replace(",-", "").replace(",–", "").partition(",")
        if big:
            return f"{read_number(number, False)} {big} {main}".replace("eins Million", "eine Million")
        euros = int(re.sub(r"[.\s']", "", integer) or 0)
        cents_value = int((cents + "0")[:2]) if cents and cents.isdigit() else 0
        if euros == 0 and cents_value:
            return f"{number_words(cents_value)} {sub}"
        words = f"{'ein' if euros == 1 else number_words(euros)} {main}"
        return words + (f" {number_words(cents_value)}" if cents_value else "")

    money_num = rf"({NUM})(?:,[-–])?"
    for symbol, main, sub in CURRENCIES:
        text = re.sub(rf"{_LEFT}{money_num}{scale}\s?(?:{symbol})(?![\wäöü])",
                      lambda m, main=main, sub=sub: amount(m.group(1), m.group(2), main, sub), text)
        text = re.sub(rf"(?:{symbol})\s?{money_num}{scale}(?![\d])",
                      lambda m, main=main, sub=sub: amount(m.group(1), m.group(2), main, sub), text)
    return text


def _scales(text: str) -> str:
    def scale(match):
        number, word = match.group(1), match.group(2)
        if number == "1":
            return {"Millionen": "eine Million", "Million": "eine Million", "Milliarden": "eine Milliarde",
                    "Milliarde": "eine Milliarde", "Billionen": "eine Billion", "Tausend": "eintausend"}[word]
        if word == "Tausend":
            return read_number(number, False) + "tausend"
        plural = {"Million": "Millionen", "Milliarde": "Milliarden"}.get(word, word)
        return f"{read_number(number, False)} {plural}"
    return re.sub(rf"{_LEFT}({NUM})\s(Tausend|Millionen|Million|Milliarden|Milliarde|Billionen)\b", scale, text)


def _percent_and_units(text: str) -> str:
    text = re.sub(rf"{_LEFT}({NUM})\s?%", lambda m: f"{read_number(m.group(1))} Prozent", text)
    text = re.sub(rf"{_LEFT}({NUM})\s?‰", lambda m: f"{read_number(m.group(1))} Promille", text)
    text = re.sub(r"(?<=\s)%(?=\s)", "Prozent", text)
    for symbol, one, many, feminine in UNITS:
        end = r"(?![\wäöü²³/])" if symbol[-1].isalnum() else ""

        def unit(match, one=one, many=many, feminine=feminine):
            number = match.group(1)
            if number == "1":
                previous = _previous_word(match.string, match.start())
                return f"{one_article(previous, one, 'f' if feminine else 'm')} {one}"
            return f"{read_number(number)} {many}"
        text = re.sub(rf"{_LEFT}([-−]?(?:{NUM}))\s?{re.escape(symbol)}{end}", unit, text)
    return text


def _fractions_ranges_math(text: str) -> str:
    fractions = {"1/2": "ein halb", "1/3": "ein Drittel", "2/3": "zwei Drittel", "1/4": "ein Viertel",
                 "3/4": "drei Viertel", "1/8": "ein Achtel", "24/7": "rund um die Uhr", "½": "ein halb",
                 "¼": "ein Viertel", "¾": "drei Viertel", "⅓": "ein Drittel"}
    for written, said in fractions.items():
        text = re.sub(rf"(?<![\d/]){re.escape(written)}(?![\d/])", said, text)
    text = re.sub(r"(\d)\s?[x×]\s?(?=\d)", r"\1 mal ", text)
    text = re.sub(r"(\d)\s?\*\s?(?=\d)", r"\1 mal ", text)
    text = re.sub(r"(\d)\s?÷\s?(?=\d)", r"\1 geteilt durch ", text)
    text = re.sub(r"(\d)\s?:\s(?=\d)", r"\1 geteilt durch ", text)
    text = re.sub(r"(\d)\s?/\s?(?=\d)", r"\1 durch ", text)
    text = re.sub(r"(\d)\s?=\s?", r"\1 gleich ", text)
    text = re.sub(r"\s=\s", " gleich ", text)
    text = re.sub(r"(\d)\s?\+\s?(?=\d)", r"\1 plus ", text)
    text = re.sub(r"(\d)\s[-−]\s(?=\d)", r"\1 minus ", text)
    text = re.sub(r"\s?±\s?", " plus minus ", text)
    text = re.sub(r"\s?≈\s?|(?<![\w])~\s?(?=\d)", " ungefähr ", text)
    text = re.sub(r"\s?≤\s?", " kleiner gleich ", text)
    text = re.sub(r"\s?≥\s?", " größer gleich ", text)
    text = re.sub(r"(?<=[\d\s])<\s?(?=[\d-])", " kleiner als ", text)
    text = re.sub(r"(?<=[\d\s])>\s?(?=[\d-])", " größer als ", text)
    # ranges: "10–20", "2020-2025", "S. 5–7"
    text = re.sub(rf"{_LEFT}({NUM})\s?[–—-]\s?({NUM}){_RIGHT}", r"\1 bis \2", text)
    # negative numbers
    text = re.sub(r"(?:(?<=^)|(?<=[\s(]))[-−–](?=\d)", "minus ", text)
    return text


def _ordinals(text: str) -> str:
    def adverb(match):
        n = int(match.group(2))
        return match.group(1) + ordinal_words(n, "ens").capitalize() + ", "
    text = re.sub(r"(?m)^(\s*)(\d{1,2})\.\s+(?=\S)", adverb, text)

    def ordinal(match):
        n, after = int(match.group(1)), match.group(2)
        previous = _previous_word(match.string, match.start())
        known = previous.lower() in _ORD_EN | _ORD_E | _ORD_ER
        next_word = re.match(r"[\wÄÖÜäöüß]+", after)
        noun = next_word.group(0) if next_word else ""
        if not (known or noun in _ORDINAL_NOUNS or (noun[:1].islower() and noun not in {"und", "oder"})):
            return match.group(0)
        default = "e" if noun in _ORDINAL_NOUNS else "e"
        return ordinal_words(n, _ending_for(previous, default)) + after
    text = re.sub(r"(?<![\d.,])(\d{1,4})\.(\s+[\wÄÖÜäöüß])", ordinal, text)
    return text


def _plain_numbers(text: str) -> str:
    # digits glued to letters: "Qwen3" -> "Qwen 3", "3D" -> "3 D", "5a" -> "5 a"
    text = re.sub(r"(?<=[A-Za-zÄÖÜäöüß])(?=\d)", " ", text)
    text = re.sub(r"(?<=\d)(?=[A-Za-zÄÖÜäöüß])", " ", text)
    # version numbers: 3.5.1
    text = re.sub(r"(?<![\d.,])\d+(?:\.\d+){2,}(?![\d])",
                  lambda m: " Punkt ".join(read_number(p) for p in m.group(0).split(".")), text)
    # English decimal point: 3.5 / 0.75 (a group of exactly three digits is a thousands separator)
    text = re.sub(r"(?<![\d.,])(\d+)\.(\d{1,2}|\d{4,})(?![\d.,]\d|\d)",
                  lambda m: f"{read_number(m.group(1))} Komma {digits_words(m.group(2))}", text)

    def single(match):
        number = match.group(1)
        if number in {"1", "01"}:
            previous = _previous_word(match.string, match.start())
            next_word = re.match(r"\s([A-ZÄÖÜ][a-zäöüß]+)", match.string[match.end():])
            if next_word and not previous[:1].isupper():
                return one_article(previous, next_word.group(1))
        return read_number(number)
    text = re.sub(rf"(?<![\w,])({NUM})(?![\d]|,\d)", single, text)
    return text


def _symbols(text: str) -> str:
    text = re.sub(r"\s*&\s*", " und ", text)
    text = re.sub(r"(?<=\s)\+(?=\s)", "plus", text)
    text = re.sub(r"\+(?=\s?\d)", "plus ", text)
    text = re.sub(r"\s[–—]\s|\s-\s", ", ", text)
    text = re.sub(r"\s*(?:→|⇒|->|=>)\s*", ", ", text)
    text = re.sub(r"\s*(?:←|<-)\s*", ", ", text)
    text = re.sub(r"@", " at ", text)
    text = re.sub(r"#(?=\s?\d)", "Nummer ", text)
    text = re.sub(r"Ø\s?", "durchschnittlich ", text)
    text = re.sub(r"°", " Grad", text)
    text = re.sub(r"\bpro\b|(?<=[\wäöü])/(?=(?:Monat|Jahr|Tag|Woche|Stunde|Std|Person|Stück|Nacht|Kopf|Liter|Kilo)\b)",
                  " pro ", text)
    text = re.sub(r"\b(und|oder)/(?=\w)", r"\1 ", text)
    text = re.sub(r"(?<=\w)/(und|oder)\b", r" \1", text)
    text = re.sub(r"(?<=[A-Za-zÄÖÜäöüß])/(?=[A-Za-zÄÖÜäöüß])", " oder ", text)
    text = re.sub(r"[|_#*\\]", " ", text)
    text = re.sub(r"[“”„\"«»]", "", text)
    text = re.sub(r"\(\s*\)", "", text)
    return text


def speakable(text: str) -> str:
    """Everything a German speaker would say instead of what is written."""
    text = _clean_markdown(text)
    text = _phone_numbers(text)
    text = _dates(text)
    text = expand_abbreviations(text)
    text = _legal(text)
    text = _times(text)
    text = _years(text)
    text = _money(text)
    text = _scales(text)
    text = _percent_and_units(text)
    text = _fractions_ranges_math(text)
    text = _ordinals(text)
    text = _plain_numbers(text)
    text = _symbols(text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    text = re.sub(r",\s*,", ",", text)
    return text.strip()
