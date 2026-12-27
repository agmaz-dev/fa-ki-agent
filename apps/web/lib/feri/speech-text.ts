/** Text preparation for spoken German: abbreviations in full, sentence splitting for streaming TTS. */

const ABBREVIATIONS: Array<[string, string]> = [
  ["z. B.", "zum Beispiel"], ["z. T.", "zum Teil"], ["d. h.", "das heißt"], ["u. a.", "unter anderem"],
  ["u. U.", "unter Umständen"], ["v. a.", "vor allem"], ["o. Ä.", "oder Ähnliches"], ["o. ä.", "oder ähnliches"],
  ["s. o.", "siehe oben"], ["s. u.", "siehe unten"], ["i. d. R.", "in der Regel"], ["m. E.", "meines Erachtens"],
  ["bzw.", "beziehungsweise"], ["usw.", "und so weiter"], ["etc.", "et cetera"], ["ca.", "circa"],
  ["evtl.", "eventuell"], ["ggf.", "gegebenenfalls"], ["inkl.", "inklusive"], ["zzgl.", "zuzüglich"],
  ["vgl.", "vergleiche"], ["sog.", "sogenannte"], ["bspw.", "beispielsweise"], ["Nr.", "Nummer"],
  ["Dr.", "Doktor"], ["Prof.", "Professor"], ["Str.", "Straße"], ["Tel.", "Telefon"], ["Mio.", "Millionen"],
  ["Mrd.", "Milliarden"], ["gem.", "gemäß"], ["Abs.", "Absatz"], ["Jh.", "Jahrhundert"],
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const PATTERNS = ABBREVIATIONS.map(([short, full]) => {
  const parts = short.split(" ").map(escape);
  const first = short[0];
  if (first !== first.toUpperCase()) parts[0] = `[${first}${first.toUpperCase()}]${parts[0].slice(1)}`;
  return { re: new RegExp(`(?<![\\p{L}\\p{N}_])${parts.join("\\s*")}`, "gu"), full };
});

export function expandAbbreviations(text: string): string {
  let out = text;
  for (const { re, full } of PATTERNS) {
    out = out.replace(re, (m) => (m[0] !== m[0].toLowerCase() ? full[0].toUpperCase() + full.slice(1) : full));
  }
  return out;
}

/**
 * Strips fenced code blocks before speech preparation: completed blocks are removed without
 * hiding prose that follows them, while an unclosed trailing block during streaming is held
 * back so raw code is never read aloud.
 */
export function stripStreamingCodeBlocks(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/```[\s\S]*$/, " ")
    .replace(/`{1,2}$/, "");
}

const ORDINAL_FOLLOWER =
  /^(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|Jan\.|Feb\.|Okt\.|Nov\.|Dez\.|Platz|Stock|Etage|Klasse|Mal|Quartal|Jahrhundert|Kapitel|Auflage|Liga|Advent|Geburtstag|Weltkrieg|Halbjahr|Semester|Spieltag|Runde|\p{Ll}|\d)/u;

/**
 * Splits complete sentences off the front of a streaming buffer. A sentence only ends at
 * punctuation followed by whitespace, so a buffer ending in "z." waits for the next chunk.
 */
export function takeCompleteSentences(text: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let rest = text;
  const pattern = /^([\s\S]{18,}?[.!?…]+)\s+/;
  while (true) {
    const match = rest.match(pattern);
    if (!match) break;
    const sentence = match[1].trim();
    // An abbreviation at the very end of the buffer may still be incomplete ("z." before " B.").
    if (/(?:^|[\s(])\p{L}{1,4}\.$/u.test(sentence) && rest.slice(match[0].length).trim() === "") break;
    // "am 19. Dezember", "der 3. Platz", "§ 5 Abs. 2": a number with a full stop is no sentence end
    // when a month, a lowercase word, an ordinal noun or another number follows (or nothing yet).
    if (/(?:^|[\s(§])\d{1,4}\.$/u.test(sentence)) {
      const after = rest.slice(match[0].length);
      if (after.trim() === "" || ORDINAL_FOLLOWER.test(after)) {
        const more = rest.slice(match[0].length).match(pattern);
        if (!more) break;
        const joined = `${sentence} ${more[1].trim()}`;
        sentences.push(joined);
        rest = rest.slice(match[0].length + more[0].length);
        continue;
      }
    }
    sentences.push(sentence);
    rest = rest.slice(match[0].length);
  }
  return { sentences, rest };
}

/**
 * For the very first piece of a reply: cut at the first comma, semicolon, colon or dash after a
 * few words, so the voice can start before the whole first sentence is written.
 */
export function takeFirstClause(text: string): { clause: string | null; rest: string } {
  const match = text.match(/^([\s\S]{24,}?[,;:–—])\s+/);
  if (!match) return { clause: null, rest: text };
  return { clause: match[1].trim(), rest: text.slice(match[0].length) };
}

/** Sample rate of the speech service's raw PCM stream (16-bit little-endian, mono). */
export const PCM_RATE = 24000;

/**
 * Turns streamed 16-bit PCM bytes into float samples. Returns the samples for all complete
 * frames and the leftover byte when a network chunk ended in the middle of a sample.
 */
export function pcm16ToFloat(bytes: Uint8Array): { samples: Float32Array; leftover: Uint8Array } {
  const usable = bytes.length - (bytes.length % 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, usable);
  const samples = new Float32Array(usable / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
  return { samples, leftover: bytes.slice(usable) };
}
