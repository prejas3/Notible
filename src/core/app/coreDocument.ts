// Stored note content <-> the Markdown text CoreMarkdownEditor edits.
// Moved out of CoreOnlyApp.tsx unchanged.

export const EMPTY_EDITOR_PARAGRAPH = "\u200b";
export const LITERAL_PARAGRAPH_PREFIX = "\u200b\u200b";
export const MARKDOWN_PUNCTUATION = /[!-/:-@\[-`{-~]/gu;
const ESCAPED_MARKDOWN_PUNCTUATION = /\\([!-/:-@\[-`{-~])/gu;

export function escapeLiteralParagraph(text: string) {
  return text.replace(MARKDOWN_PUNCTUATION, "\\$&");
}

export function unescapeLiteralParagraph(text: string) {
  return text.replace(ESCAPED_MARKDOWN_PUNCTUATION, "$1");
}

export function readableDocumentText(text: string) {
  return text.split("\n").map((line) => line.startsWith(LITERAL_PARAGRAPH_PREFIX)
    ? unescapeLiteralParagraph(line.slice(LITERAL_PARAGRAPH_PREFIX.length))
    : line === EMPTY_EDITOR_PARAGRAPH ? "" : line).join("\n");
}

/** A line written as Markdown with every punctuation mark escaped (`\*not a list\*`)
 * is a literal paragraph: it gets LITERAL_PARAGRAPH_PREFIX so the editor shows it
 * as typed. Lines inside a fenced code block are code and stay as they are.
 * Shared by Markdown import and the MCP server's writes (NO-251). */
export function markLiteralLines(lines: string[]): string[] {
  let fence: string | undefined;
  return lines.map((line) => {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line);
    if (fence) {
      if (delimiter && delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length && !delimiter[2].trim()) fence = undefined;
      return line;
    }
    if (delimiter) {
      fence = delimiter[1];
      return line;
    }
    const literal = unescapeLiteralParagraph(line);
    return line !== literal && escapeLiteralParagraph(literal) === line ? LITERAL_PARAGRAPH_PREFIX + line : line;
  });
}

/** The editor's text without its layout markers: an empty-line marker is an
 * empty line, a literal paragraph keeps its escapes. The form exported to .md
 * and shown to AI assistants over MCP. */
export function withoutLayoutMarkers(text: string): string {
  return text.split("\n").map((line) => line === EMPTY_EDITOR_PARAGRAPH ? ""
    : line.startsWith(LITERAL_PARAGRAPH_PREFIX) ? line.slice(LITERAL_PARAGRAPH_PREFIX.length) : line).join("\n");
}

/** Mark type name (Tiptap's `bold`/`strong`, `italic`/`em`, etc.) -> the
 * Markdown delimiter CoreMarkdownEditor's own dialect uses for it. */
const MARK_TYPE_DELIMITER: Record<string, string> = { bold: "**", strong: "**", italic: "*", em: "*", underline: "__", u: "__", strike: "~~", s: "~~", del: "~~", highlight: "==", mark: "==" };
/** Fixed wrap order so e.g. bold+italic always serializes as `***text***`
 * rather than depending on the marks array's incidental order. */
const MARK_WRAP_ORDER = ["**", "__", "~~", "==", "*"];

function markdownInline(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const value = node as { type?: unknown; text?: unknown; marks?: unknown };
  if (value.type === "hardBreak") return "\n";
  if (typeof value.text !== "string") return "";
  const delimiters = new Set<string>();
  let code = false;
  let href = "";
  if (Array.isArray(value.marks)) {
    for (const mark of value.marks) {
      const markType = mark && typeof mark === "object" ? (mark as { type?: unknown }).type : undefined;
      const delimiter = typeof markType === "string" ? MARK_TYPE_DELIMITER[markType] : undefined;
      if (delimiter) delimiters.add(delimiter);
      // NO-245 MARKDOWN-CORPUS: code and link marks were dropped (the MCP copy kept them).
      if (markType === "code") code = true;
      const markHref = markType === "link" ? (mark as { attrs?: { href?: unknown } }).attrs?.href : undefined;
      if (typeof markHref === "string" && markHref) href = markHref;
    }
  }
  const marked = MARK_WRAP_ORDER.filter((delimiter) => delimiters.has(delimiter)).reduce((text, delimiter) => `${delimiter}${text}${delimiter}`, code ? `\`${value.text}\`` : value.text);
  return href ? `[${marked}](${href})` : marked;
}

function markdownInlineChildren(node: unknown): string {
  const value = node && typeof node === "object" ? (node as { content?: unknown[] }) : null;
  return Array.isArray(value?.content) ? value.content.map(markdownInline).join("") : "";
}

function markdownTableCellText(cell: unknown): string {
  const value = cell && typeof cell === "object" ? (cell as { content?: unknown[] }) : null;
  return (value?.content ?? []).map((paragraph) => markdownInlineChildren(paragraph)).join(" ").trim();
}

function markdownFromTable(node: { content?: unknown[] }): string {
  const isRow = (candidate: unknown): candidate is { content?: unknown[] } =>
    !!candidate && typeof candidate === "object" && (candidate as { type?: unknown }).type === "tableRow";
  const rows = (node.content ?? []).filter(isRow).map((row) => (row.content ?? []).map(markdownTableCellText));
  if (rows.length === 0) return "";
  const header = rows[0];
  const body = rows.slice(1);
  return [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`, ...body.map((row) => `| ${row.join(" | ")} |`)].join("\n");
}

/** Renders one Tiptap block node (and, recursively, its children) as the
 * equivalent line(s) of CoreMarkdownEditor's own Markdown dialect — see
 * renderCoreMarkdown in CoreMarkdownEditor.tsx for the syntax this must
 * match (headings, `- `/`1. `/`- [ ] ` lists, fenced code, `![]()` images,
 * `| a | b |` tables, `> ` quotes). Anything unrecognized falls back to
 * concatenating its children so no content is silently dropped. */
function markdownFromNode(node: unknown, listContext: { ordered: boolean; start: number } | null = null, indexInList = 0): string {
  if (!node || typeof node !== "object") return "";
  const value = node as { type?: unknown; attrs?: Record<string, unknown>; content?: unknown[] };
  const attrs = value.attrs ?? {};
  switch (value.type) {
    case "text":
      return markdownInline(value);
    case "paragraph": {
      const text = markdownInlineChildren(value);
      if (attrs.notibleLayout === "literal") return LITERAL_PARAGRAPH_PREFIX + escapeLiteralParagraph(text);
      if (attrs.notibleLayout === "empty" && !text) return EMPTY_EDITOR_PARAGRAPH;
      return text;
    }
    case "heading": {
      const level = Math.min(6, Math.max(1, Math.trunc(Number(attrs.level)) || 1));
      return `${"#".repeat(level)} ${markdownInlineChildren(value)}`;
    }
    case "codeBlock": {
      const lang = typeof attrs.language === "string" ? attrs.language : "";
      const code = (value.content ?? []).map((child) => (child && typeof child === "object" ? (child as { text?: unknown }).text ?? "" : "")).join("");
      return `\`\`\`${lang}\n${code}\n\`\`\``;
    }
    case "image": {
      const alt = typeof attrs.alt === "string" ? attrs.alt : "";
      const src = typeof attrs.src === "string" ? attrs.src : "";
      return `![${alt}](${src})`;
    }
    case "horizontalRule":
      return "---";
    case "blockquote":
      return (value.content ?? []).map((child) => markdownFromNode(child)).join("\n").split("\n").map((line) => `> ${line}`).join("\n");
    case "bulletList":
      return (value.content ?? []).map((child, itemIndex) => markdownFromNode(child, { ordered: false, start: 1 }, itemIndex)).join("\n");
    case "orderedList": {
      const start = Number(attrs.start) || 1;
      return (value.content ?? []).map((child, itemIndex) => markdownFromNode(child, { ordered: true, start }, itemIndex)).join("\n");
    }
    case "taskList":
      return (value.content ?? []).map((child) => markdownFromNode(child)).join("\n");
    case "listItem": {
      const inner = (value.content ?? []).map((child) => markdownFromNode(child)).join(" ").trim();
      const prefix = listContext?.ordered ? `${listContext.start + indexInList}. ` : "- ";
      return `${prefix}${inner}`;
    }
    case "taskItem":
    case "checkboxItem": {
      const inner = (value.content ?? []).map((child) => markdownFromNode(child)).join(" ").trim();
      return `- [${attrs.checked === true ? "x" : " "}] ${inner}`;
    }
    case "table":
      return markdownFromTable(value);
    default:
      return (value.content ?? []).map((child) => markdownFromNode(child)).join("\n");
  }
}

/** Converts stored note content — a Tiptap-shaped doc JSON, whether authored
 * by this app's own flat-paragraph convention or by a richer editor
 * elsewhere (marks, headings, lists, tables, images, code blocks) — into
 * the plain Markdown text CoreMarkdownEditor edits. This is a one-way,
 * best-effort conversion: saving back through documentFromText re-flattens
 * everything into plain paragraphs holding literal Markdown syntax, which
 * CoreMarkdownEditor's own renderer (renderCoreMarkdown) already knows how
 * to redisplay, so nothing is lost from the user's point of view even
 * though the original Tiptap node types don't survive a round trip. */
export function textFromDocument(raw: string, preserveTrailingWhitespace = false, blockSeparator = "\n") {
  try {
    const document = JSON.parse(raw) as { content?: unknown[] };
    if (!Array.isArray(document.content)) return "";
    // Exact inverse of documentFromText, which stores one paragraph per line
    // (blank lines included). Dropping the empties and re-joining with "\n\n"
    // used to fabricate a blank line between every stored line, which split
    // each consecutive list run into a separate <ol> — so every reload
    // restarted the numbering and Enter inside a list produced duplicates.
    const markdown = document.content.map((node) => markdownFromNode(node)).join(blockSeparator);
    return preserveTrailingWhitespace ? markdown : markdown.trimEnd();
  } catch {
    return raw;
  }
}

type FlatParagraph = {
  type: "paragraph";
  attrs?: { notibleLayout?: unknown };
  content?: { type: "text"; text: string; marks?: unknown[] }[];
};

/** CCS/1 RULE: Core and Rust encode the same flat nodes with different JSON key orders. */
export function parseFlatDocument(raw: string): { type: "doc"; content: FlatParagraph[] } | undefined {
  try {
    const doc = JSON.parse(raw) as { type?: unknown; content?: FlatParagraph[] } | null;
    if (doc?.type !== "doc" || !Array.isArray(doc.content)) return undefined;
    const flat = doc.content.every((paragraph) => {
      if (paragraph?.type !== "paragraph") return false;
      if (paragraph.content === undefined) return true;
      if (!Array.isArray(paragraph.content) || paragraph.content.length > 1) return false;
      return paragraph.content.every((node) => node?.type === "text"
        && typeof node.text === "string" && !node.text.includes("\n")
        && (node.marks === undefined || (Array.isArray(node.marks) && node.marks.length === 0)));
    });
    if (flat) return { ...doc, type: "doc", content: doc.content };
  } catch { /* Older content can be plain Markdown. */ }
  return undefined;
}

export function documentFromText(text: string, encodeEditorLayout = false, previousContent?: string) {
  let previous: unknown[] | undefined;
  if (encodeEditorLayout && previousContent?.includes(EMPTY_EDITOR_PARAGRAPH)) {
    try { previous = JSON.parse(previousContent)?.content; } catch { /* Older content can be plain Markdown. */ }
  }
  return JSON.stringify({ type: "doc", content: paragraphsFromLines(text.split("\n"), encodeEditorLayout, previous) });
}

function paragraphsFromLines(lines: string[], encodeEditorLayout: boolean, previous?: unknown[]): FlatParagraph[] {
  const legacyMarkers = new Map<string, number>();
  if (encodeEditorLayout && Array.isArray(previous)) {
    for (const paragraph of previous) {
      const line = markdownInlineChildren(paragraph);
      if (line === EMPTY_EDITOR_PARAGRAPH || line.startsWith(LITERAL_PARAGRAPH_PREFIX)) {
        legacyMarkers.set(line, (legacyMarkers.get(line) ?? 0) + 1);
      }
    }
  }
  return lines.map((line) => {
    const legacyCount = legacyMarkers.get(line) ?? 0;
    if (legacyCount) legacyMarkers.set(line, legacyCount - 1);
    if (encodeEditorLayout && !legacyCount && line === EMPTY_EDITOR_PARAGRAPH) {
      return { type: "paragraph", attrs: { notibleLayout: "empty" } };
    }
    if (encodeEditorLayout && !legacyCount && line.startsWith(LITERAL_PARAGRAPH_PREFIX)) {
      return {
        type: "paragraph",
        attrs: { notibleLayout: "literal" },
        content: [{ type: "text", text: unescapeLiteralParagraph(line.slice(LITERAL_PARAGRAPH_PREFIX.length)) }],
      };
    }
    return line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" };
  });
}

export function spliceFlatDocument(doc: NonNullable<ReturnType<typeof parseFlatDocument>>, from: number, to: number, lines: string[]) {
  const previous = doc.content.slice(from, to);
  const replacement = paragraphsFromLines(lines, true, previous).map((node, index) => {
    const original = previous[index];
    if (previous.length !== lines.length || !original) return node;
    if (markdownFromNode(original) === lines[index]) return original;
    const text = node.content?.[0];
    const oldText = original.content?.[0];
    if (text && oldText && original.attrs?.notibleLayout === node.attrs?.notibleLayout) {
      return { ...original, content: [{ ...oldText, text: text.text }] };
    }
    return node;
  });
  return JSON.stringify({ ...doc, content: [...doc.content.slice(0, from), ...replacement, ...doc.content.slice(to)] });
}
