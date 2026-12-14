/**
 * Taking credentials out of what the log keeps.
 *
 * Two ways: the values the host knows to be secret, and the shapes credentials come in. It is done
 * before an entry is stored, so the panel, a copied report and an export all hold the same text.
 * A value that is encoded some other way comes through, so it is a guard against accidents and
 * not a boundary.
 *
 * What is matched is bounded everywhere: the text can be anybody's, and long.
 */

/** Shorter than this and a "secret" would be cut out of ordinary words. */
const MIN_SECRET = 8;

export const HIDDEN = "[redacted]";

/** A field whose name says its value is a credential: `apiKey`, `password`, `access_token`. */
const SECRET_FIELD =
  /(?:api[_-]?key|access[_-]?key|private[_-]?key|passw(?:or)?d|secret|token|authorization|cookie)$/i;

/** Whether a field named `name` holds a credential, whatever its value looks like. */
export const namesSecret = (name: string): boolean => SECRET_FIELD.test(name);

const SHAPES: readonly [RegExp, string][] = [
  // A whole header: its value has spaces and separators in it, up to the quote or line it ends at.
  [
    /\b((?:proxy-)?authorization|(?:set-)?cookie)(["']?\s{0,4}[:=]\s{0,4}["']?)[^"'\r\n]{4,4000}/gi,
    `$1$2${HIDDEN}`,
  ],
  [/\b(bearer|basic)\s{1,4}[\w.~+/=-]{8,4000}/gi, `$1 ${HIDDEN}`],
  // Whoever an address signs in as.
  [/(\b[a-z][a-z\d+.-]{0,30}:\/\/)[^\s/?#"']{1,500}@/gi, `$1${HIDDEN}@`],
  // A value under a name that says what it is: in a query string, a header or JSON.
  [
    /(api[_-]?key|access[_-]?key|private[_-]?key|passw(?:or)?d|secret|token)(["']?\s{0,4}[:=]\s{0,4}["']?)(?!\[redacted\])[^\s"',;&}]{4,4000}/gi,
    `$1$2${HIDDEN}`,
  ],
  [/([?&](?:code|key|sig|signature)=)[^\s&#"']{1,4000}/gi, `$1${HIDDEN}`],
  [
    /\b(?:sk|pk|rk|ak|xox[abprs]|gh[opsu]|github_pat)[-_][\w-]{12,500}/g,
    HIDDEN,
  ],
  [/\bAIza[\w-]{30,60}/g, HIDDEN],
  [/\beyJ[\w-]{8,4000}\.[\w-]{8,4000}\.[\w-]{0,4000}/g, HIDDEN],
  // Capability addresses: the path is the credential. By what the host's own look like, so that
  // `/usr/share/…` and `.git/hooks/…` stay.
  [/(\/(?:share|hooks)\/)[\w-]{32,500}/g, `$1${HIDDEN}`],
  [/(\/preview\/)[\w-]{1,200}\.\d{1,20}\.[\w-]{20,500}/g, `$1${HIDDEN}`],
];

export function scrub(text: string, secrets: readonly string[]): string {
  return scrubberOf(secrets)(text);
}

/** `scrub` for many texts with the same secrets, which are sorted once. */
export function scrubberOf(
  secrets: readonly string[],
): (text: string) => string {
  // Longest first: one secret can be part of another.
  const known = secrets
    .filter((value) => value.length >= MIN_SECRET)
    .sort((a, b) => b.length - a.length);
  // One pass to see whether any of them is there, instead of one pass for each.
  const anyKnown =
    known.length === 0
      ? undefined
      : new RegExp(known.map((value) => RegExp.escape(value)).join("|"));
  return (text) => {
    let clean = text;
    if (anyKnown?.test(text) === true)
      for (const secret of known) clean = clean.replaceAll(secret, HIDDEN);
    for (const [shape, put] of SHAPES) clean = clean.replace(shape, put);
    return clean;
  };
}
