/** Pure inline-mark parsing shared by CoreMarkdownEditor.tsx, kept in a
 * plain .ts module (no JSX) so it can be imported and tested directly by a
 * Node script — CoreMarkdownEditor.tsx itself can't be, since
 * --experimental-strip-types can't load .tsx files. */

import { expandMediaReference } from "./mediaRef.ts";

export function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/** escapeHtml's inverse, for the four entities it writes. */
function unescapeHtml(value: string) {
  return value.replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

/** Inline mark syntax this dialect recognizes, checked in this order so
 * `**bold**` matches before the single-star italic pattern does. */
export const INLINE_MARK_PATTERN = /`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|==(.+?)==|\*(.+?)\*|(?<![\\\p{L}\p{N}_/.=:?&#%+@-])_([^_\s](?:[^_\n]*[^_\s])?)_(?![\p{L}\p{N}_/\\])|!\[((?:\\.|[^\\\]])*)\]\(([^)]*)\)|(\[\[([^\]|]+)(?:\|[^\]]+)?\]\])|(\[\^([^\]\s]+)\])|\[((?:\\.|[^\\[\]])+)\]\(((?:https?:\/\/|mailto:)[^\s()]+|#[^\s()#]+)\)/gu;

/** A web or mail address a link may point at — nothing else (no javascript:,
 * no file:), since a link in a synced note is untrusted input. */
export const LINK_URL = /^(?:https?:\/\/|mailto:)[^\s()]+$/iu;

/** `[text](#anchor)`: a heading in the same note, as GitHub and ReportIt's
 * Markdown export write a contents list (NO-398). Never leaves the note. */
export const HEADING_LINK = /^#[^\s()#]+$/u;

/** GitHub's heading anchors, in document order: lower case, punctuation
 * dropped, spaces to dashes, a repeat gets -1, -2 (github-slugger). */
export function headingSlugs(texts: string[]): string[] {
  const seen = new Map<string, number>();
  return texts.map((text) => {
    const base = text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /gu, "-");
    let slug = base;
    if (seen.has(base)) {
      let count = seen.get(base) ?? 0;
      do { count += 1; slug = `${base}-${count}`; } while (seen.has(slug));
      seen.set(base, count);
    }
    seen.set(slug, 0);
    return slug;
  });
}

export const MARKDOWN_IMAGE_LINE = /^!\[((?:\\.|[^\\\]])*)\]\(([^)]*)\)$/u;

/** A picture on the web: `![alt](https://…)`, as pasted from a page (NO-246). */
export const REMOTE_IMAGE_SOURCE = /^https?:\/\/[^\s]+$/iu;

/** The remote picture card's words, set by the editor in the app's language. */
const remoteImageWords = { download: "Download into note", picture: "Picture from the web" };
export function setRemoteImageWords(words: { download: string; picture: string }) {
  remoteImageWords.download = words.download;
  remoteImageWords.picture = words.picture;
}

/** A resized image uses a standard Markdown image title. The media path
 * remains independently readable by other editors and the media scanner.
 *
 * CCS/1 RULE:REMOTE-IMAGE-CARD (NO-253) | a web picture renders with no src (nothing is fetched, nothing looks broken): the <img> keeps alt and address for the Markdown, hidden; a card beside it shows alt, host and "Download into note" | the card is chrome (.core-md-remote-card): serializers, caret maths and snippets skip it */
export function imageHtml(escapedAlt: string, escapedTarget: string) {
  const target = escapedTarget;
  const sized = /^(.*?) 'notible-width=(\d{1,4})'$/u.exec(target);
  const source = sized?.[1] ?? target;
  const width = sized ? ` width="${Number(sized[2])}"` : "";
  const alt = escapedAlt.replace(/\\([\\[\]])/gu, "$1");
  if (REMOTE_IMAGE_SOURCE.test(source)) {
    // Both callers pass HTML-escaped text: the address goes into attributes as it is.
    const address = source;
    let host = "";
    try { host = new URL(unescapeHtml(address)).host; } catch { /* no host line */ }
    return `<img class="core-md-image core-md-remote-image" alt="${alt}" data-remote-src="${address}"${width}>`
      + `<span class="core-md-remote-card" contenteditable="false" data-remote-src="${address}">`
      + `<span class="core-md-remote-alt">${alt || escapeHtml(remoteImageWords.picture)}</span>`
      + `<span class="core-md-remote-host">${escapeHtml(host)}</span>`
      + `<button type="button" class="core-md-remote-download">${escapeHtml(remoteImageWords.download)}</button></span>`;
  }
  return `<img class="core-md-image" alt="${alt}" src="${escapeHtml(expandMediaReference(unescapeHtml(source)))}"${width}>`;
}

/** Every `![alt](url)` image of `url` now points at the downloaded `media/…` file
 * (a size title stays). Links to the same address are left alone (REMOTE-IMAGE-CARD). */
export function replaceRemoteImage(markdown: string, url: string, mediaReference: string) {
  const address = url.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return markdown.replace(new RegExp(`(!\\[(?:\\\\.|[^\\\\\\]])*\\]\\()${address}(?=\\)| ')`, "gu"), (_match, open: string) => open + mediaReference);
}

const LIVE_INLINE_MARKS = [
  { closes: "*", tag: "strong", pattern: /(?<![\\\p{L}\p{N}*])\*\*([^*\s](?:[^*\n]*[^*\s])?)\*\*$/u },
  { closes: "*", tag: "em", pattern: /(?<![\\\p{L}\p{N}*])\*([^*\s](?:[^*\n]*[^*\s])?)\*$/u },
  { closes: "_", tag: "em", pattern: /(?<![\\\p{L}\p{N}_/.=:?&#%+@-])_([^_\s](?:[^_\n]*[^_\s])?)_$/u },
  { closes: "~", tag: "s", pattern: /(?<![\\\p{L}\p{N}~])~~([^~\s](?:[^~\n]*[^~\s])?)~~$/u },
  { closes: "`", tag: "code", pattern: /(?<![\\`])`([^`\n]+)`$/u },
] as const;

export function inlineMarkAtInputEnd(text: string, offset: number, closing: string) {
  if (closing === "_" && /[/\\]/u.test(text[offset] ?? "")) return null;
  if (/[\p{L}\p{N}_]/u.test(text[offset] ?? "")) return null;
  for (const { closes, tag, pattern } of LIVE_INLINE_MARKS) {
    if (closes !== closing) continue;
    const match = pattern.exec(text.slice(0, offset));
    if (match) return { tag, from: match.index, text: match[1] };
  }
  return null;
}

export function inlineHtml(value: string) {
  return escapeHtml(value).replace(INLINE_MARK_PATTERN, (_match, code, bold, underline, strike, highlight, italic, underscoreItalic, imageAlt, imageSrc, wikilink, wikilinkTarget, footnote, footnoteLabel, linkText, linkUrl) => {
    // `[text](url)` keeps every character as text, like a wikilink: the spans
    // carry no mark delimiter, so it serializes and caret-measures as plain
    // text. CSS hides the two `.core-md-link-mark` parts until the caret is
    // in the link (`.is-editing`), leaving the text and a small arrow.
    if (linkUrl !== undefined) {
      const label = linkText.replace(/\\([\\[\]])/gu, '<span class="core-md-link-mark">\\</span>$1');
      const title = linkUrl.startsWith("#") ? "Ctrl+click to go to this heading" : `Ctrl+click to open ${linkUrl}`;
      return `<span class="core-md-link" data-url="${linkUrl}" title="${title}"><span class="core-md-link-mark">[</span>${label}<span class="core-md-link-mark">](${linkUrl})</span></span>`;
    }
    if (code !== undefined) return `<code>${code}</code>`;
    if (bold !== undefined) return `<strong>${bold}</strong>`;
    if (underline !== undefined) return `<u>${underline}</u>`;
    if (strike !== undefined) return `<s>${strike}</s>`;
    if (highlight !== undefined) {
      const colour = highlightColourOf(highlight);
      return colour
        ? `<mark class="core-md-highlight" data-highlight="${colour.name}">${colour.text}</mark>`
        : `<mark class="core-md-highlight">${highlight}</mark>`;
    }
    if (italic !== undefined || underscoreItalic !== undefined) return `<em>${italic ?? underscoreItalic}</em>`;
    if (imageSrc !== undefined) return imageHtml(imageAlt, imageSrc);
    // A footnote marker keeps its literal `[^n]` text inside the span, so it
    // serializes and caret-measures exactly like a wikilink (unknown span = transparent).
    if (footnote !== undefined) return `<span class="core-md-fnref" data-fn="${footnoteLabel}">${footnote}</span>`;
    return `<span class="core-md-wikilink" data-core-wikilink="${escapeHtml((wikilinkTarget as string).trim())}" role="link" tabindex="0">${wikilink}</span>`;
  // A tab (Tab key in text) would collapse to a space in normal text flow;
  // this span keeps it a real gap and, being delimiter-free, stays "\t".
  }).replaceAll("\t", '<span class="core-md-tab">\t</span>');
}


/**
 * The pens available for highlighting.
 *
 * Named rather than free-form on purpose. The colour travels inside the note
 * as `==green:text==`, which means anything before a colon could be read as a
 * colour — so only these words are, and `==note: call them back==` stays the
 * plain yellow highlight it looks like. A fixed set is also the only way the
 * pens stay legible in both themes; a colour picker would let someone write
 * dark grey on near-black.
 */
export const HIGHLIGHT_COLOURS = ["yellow", "green", "blue", "pink", "purple", "orange"] as const;
export type HighlightColour = (typeof HIGHLIGHT_COLOURS)[number];

const HIGHLIGHT_PREFIX = new RegExp(`^(${HIGHLIGHT_COLOURS.join("|")}):([\\s\\S]+)$`, "u");

/** Split `green:text` into its pen and its text, or null for plain yellow. */
export function highlightColourOf(inner: string): { name: HighlightColour; text: string } | null {
  const match = HIGHLIGHT_PREFIX.exec(inner);
  if (!match) return null;
  return { name: match[1] as HighlightColour, text: match[2] as string };
}

/** Matches a footnote definition line: `[^1]: the source or the note`. */
export const FOOTNOTE_DEFINITION = /^\[\^([^\]\s]+)\]:\s?/u;

/** Labels of `[^n]` markers in running text (definition lines are not markers). */
export function footnoteMarkerLabels(markdown: string): Set<string> {
  const labels = new Set<string>();
  for (const line of markdown.split("\n")) {
    if (FOOTNOTE_DEFINITION.test(line)) continue;
    for (const match of line.matchAll(/\[\^([^\]\s]+)\]/gu)) labels.add(match[1]);
  }
  return labels;
}

/** Labels that have a `[^n]: …` definition line. */
export function footnoteDefinitionLabels(markdown: string): Set<string> {
  const labels = new Set<string>();
  for (const line of markdown.split("\n")) {
    const match = FOOTNOTE_DEFINITION.exec(line);
    if (match) labels.add(match[1]);
  }
  return labels;
}

/**
 * Definitions whose marker this edit just deleted. Only a label that HAD a
 * marker before and has none now qualifies, so a definition written ahead of
 * its marker is never touched — and a half-deleted marker (`[^1` while the
 * user retypes it) is left alone until it is really gone.
 */
export function orphanedFootnotes(previous: string, next: string): string[] {
  const before = footnoteMarkerLabels(previous);
  const after = footnoteMarkerLabels(next);
  const defined = footnoteDefinitionLabels(next);
  const running = next.split("\n").filter((line) => !FOOTNOTE_DEFINITION.test(line)).join("\n");
  // A marker missing its first or last character is being retyped, not deleted.
  return [...before].filter((label) => !after.has(label) && defined.has(label) && !running.includes(`[^${label}`) && !running.includes(`^${label}]`));
}

/**
 * Insert the next numbered footnote marker at a Markdown offset and open its
 * definition at the end of the document. Definitions are plain `[^n]: text`
 * lines (standard Markdown), so they export and sync as ordinary text.
 * Returns the new body and a caret position inside the fresh definition.
 */
export function insertFootnote(body: string, offset: number): { body: string; caret: number; label: string } {
  const used = [...body.matchAll(/\[\^(\d+)\]/gu)].map((match) => Number(match[1]));
  const label = String(Math.max(0, ...used) + 1);
  const at = Math.min(Math.max(offset, 0), body.length);
  const withMarker = `${body.slice(0, at)}[^${label}]${body.slice(at)}`.replace(/\s+$/u, "");
  const lastLine = withMarker.slice(withMarker.lastIndexOf("\n") + 1);
  const separator = FOOTNOTE_DEFINITION.test(lastLine) ? "\n" : "\n\n";
  const next = `${withMarker}${separator}[^${label}]: `;
  return { body: next, caret: next.length, label };
}

export const MARK_DELIMITERS: Record<string, string> = { code: "`", strong: "**", b: "**", em: "*", i: "*", u: "__", s: "~~", strike: "~~", del: "~~", mark: "==" };


/**
 * What an inline element opens with in Markdown, pen included.
 *
 * Kept here, away from the DOM, because it is arithmetic the caret depends
 * on: the editor walks Markdown characters to find a DOM position, so an
 * opening run it mis-measures puts the caret in the wrong place for the rest
 * of the line. `==green:` is six characters longer than `==`.
 */
export function markdownOpenFor(tagName: string, highlightColour?: string): string {
  const delimiter = MARK_DELIMITERS[tagName.toLowerCase()] ?? "";
  if (!delimiter) return "";
  // Only a highlight carries a pen. Without this an element that happened to
  // have a `data-highlight` attribute would be measured as six characters
  // longer than it is — and the caret arithmetic would follow it.
  if (delimiter !== MARK_DELIMITER_BY_KIND.highlight) return delimiter;
  const known = HIGHLIGHT_COLOURS.includes(highlightColour as HighlightColour);
  return known && highlightColour !== "yellow" ? `${delimiter}${highlightColour}:` : delimiter;
}

export type InlineMarkKind = "bold" | "italic" | "underline" | "strike" | "highlight";
const MARK_DELIMITER_BY_KIND: Record<InlineMarkKind, string> = { bold: "**", italic: "*", underline: "__", strike: "~~", highlight: "==" };

/** Toggle one inline mark over `body[start:end]`. Wraps plain selections;
 * unwraps a selection that already carries exactly that delimiter on both
 * ends, so clicking the same toolbar button twice is a real toggle. */
/**
 * CCS/1 RULE:READER-TEXT (NO-254) counts and snippets read what the reader sees | a code block drawn by a persistent renderer (a widget such as notible-table) hides its source (NO-250 WIDGET-SOURCE), so that source is left out | ordinary code and other rendered blocks (Mermaid) keep their visible, editable source
 * The "```lang" and closing lines are not on screen either (E9), so they go too.
 * Fences as the editor reads them: an opening "```lang" line, closed by a bare "```" line or the end of the note.
 */
export function readerMarkdown(markdown: string, widgetLanguages: ReadonlySet<string>) {
  if (!markdown.includes("```")) return markdown;
  const lines = markdown.split("\n");
  const kept: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const fence = /^```\s*([\w+-]*)\s*$/u.exec((lines[index] ?? "").trim());
    if (!fence) { kept.push(lines[index] ?? ""); continue; }
    const widget = widgetLanguages.has(fence[1].toLowerCase());
    for (index += 1; index < lines.length && lines[index]?.trim() !== "```"; index += 1) {
      if (!widget) kept.push(lines[index] ?? "");
    }
  }
  return kept.join("\n");
}

/** Words in a note's Markdown: tokens with a letter or digit in them, so
 * bullets, task boxes and heading or quote marks are not counted (E18). */
export function countWords(markdown: string) {
  return markdown.split("\n").map((line) => line.replace(BLOCK_PREFIX, "")).join(" ")
    .split(/\s+/u).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

/** The toolbar's Heading button: each selected line becomes an H2, or back to
 * text when it already is a heading. List items, quotes and tasks keep their
 * own mark (E17). */
export function toggleHeading(body: string, start: number, end: number, level?: number): { body: string; caret: number } {
  if (end > start && body[end - 1] === "\n") end -= 1;
  const from = body.lastIndexOf("\n", start - 1) + 1;
  const newline = body.indexOf("\n", end);
  const to = newline < 0 ? body.length : newline;
  const lines = body.slice(from, to).split("\n").map((line) => {
    const heading = /^(#{1,6}) (.*)$/u.exec(line);
    if (heading) return level === undefined || heading[1].length === level ? heading[2] : `${"#".repeat(level)} ${heading[2]}`;
    if (!line.trim() || /^\t*(?:> ?|- \[[ xX]\]|[-*+] |\d+\. )/u.test(line)) return line;
    return `${"#".repeat(level ?? 2)} ${line}`;
  });
  const replaced = lines.join("\n");
  return { body: body.slice(0, from) + replaced + body.slice(to), caret: from + replaced.length };
}

/** The toolbar's Link button: `[selection](https://)`, caret at the end of the
 * address so the rest of it can be typed or pasted (E17). */
export function wrapLink(body: string, start: number, end: number): { body: string; caret: number } {
  while (end > start + 1 && /\s/u.test(body[end - 1] ?? "")) end -= 1;
  const text = body.slice(start, end);
  const link = `[${text}](https://`;
  return { body: `${body.slice(0, start)}${link})${body.slice(end)}`, caret: start + link.length };
}

/** A line's nesting tabs, block mark (heading, quote, task box, bullet, number) and leading tabs. */
const BLOCK_PREFIX = /^\t*(?:#{1,6} |> ?|- \[[ xX]\] ?|[-*+] |\d+\. )?\t*/u;

export function toggleInlineMark(
  body: string,
  start: number,
  end: number,
  kind: InlineMarkKind,
  colour?: HighlightColour,
): { body: string; caret: number } {
  if (!body.slice(start, end).includes("\n")) {
    // A double-click on Windows takes the trailing space too; the mark hugs the text.
    while (end > start + 1 && /\s/u.test(body[end - 1] ?? "")) end -= 1;
    while (start < end - 1 && /\s/u.test(body[start] ?? "")) start += 1;
    return toggleLineMark(body, start, end, kind, colour);
  }
  // A mark never crosses a line break. Across lines it used to open on one line
  // and close on the next, which pushed list items out of their list (E6), so
  // each line's own text is marked, after its block mark. Last line first, so
  // the earlier offsets stay valid.
  const pieces: Array<[number, number]> = [];
  let lineStart = start;
  for (const line of body.slice(start, end).split("\n")) {
    pieces.push([lineStart, lineStart + line.length]);
    lineStart += line.length + 1;
  }
  let next = body;
  let caret = end;
  let lengthAfterLast = body.length;
  let lastDone = false;
  for (let index = pieces.length - 1; index >= 0; index -= 1) {
    let [from, to] = pieces[index];
    if (index > 0) from += BLOCK_PREFIX.exec(body.slice(from, to))?.[0].length ?? 0;
    while (from < to && /\s/u.test(body[from] ?? "")) from += 1;
    while (to > from && /\s/u.test(body[to - 1] ?? "")) to -= 1;
    if (from >= to) continue;
    const result = toggleLineMark(next, from, to, kind, colour);
    if (!lastDone) { caret = result.caret; lengthAfterLast = result.body.length; lastDone = true; }
    next = result.body;
  }
  return { body: next, caret: caret + (next.length - lengthAfterLast) };
}

function toggleLineMark(
  body: string,
  start: number,
  end: number,
  kind: InlineMarkKind,
  colour?: HighlightColour,
): { body: string; caret: number } {
  const delimiter = MARK_DELIMITER_BY_KIND[kind];
  const selected = body.slice(start, end);
  const wrapped = selected.length >= delimiter.length * 2 && selected.startsWith(delimiter) && selected.endsWith(delimiter);
  if (wrapped) {
    const inner = selected.slice(delimiter.length, selected.length - delimiter.length);
    if (kind === "highlight") {
      const current = highlightColourOf(inner);
      const bare = current?.text ?? inner;
      const asked = colour ?? "yellow";
      // Picking a DIFFERENT pen over an existing highlight recolours it;
      // picking the same one again is the toggle that removes it. Without
      // this, choosing pink over blue would just clear the highlight and the
      // second click would be needed to get any colour at all.
      if (colour && asked !== (current?.name ?? "yellow")) {
        const pen = asked === "yellow" ? "" : `${asked}:`;
        const repainted = `${delimiter}${pen}${bare}${delimiter}`;
        return { body: body.slice(0, start) + repainted + body.slice(end), caret: start + repainted.length };
      }
      return { body: body.slice(0, start) + bare + body.slice(end), caret: start + bare.length };
    }
    return { body: body.slice(0, start) + inner + body.slice(end), caret: start + inner.length };
  }
  // Re-highlighting in a different colour must not nest: strip the pen that
  // is already there before writing the new one.
  const plain = kind === "highlight" ? (highlightColourOf(selected)?.text ?? selected) : selected;
  const pen = kind === "highlight" && colour && colour !== "yellow" ? `${colour}:` : "";
  const next = `${delimiter}${pen}${plain}${delimiter}`;
  return { body: body.slice(0, start) + next + body.slice(end), caret: start + next.length };
}
