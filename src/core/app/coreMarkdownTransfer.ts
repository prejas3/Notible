import { LITERAL_PARAGRAPH_PREFIX, escapeLiteralParagraph, parseFlatDocument, textFromDocument, unescapeLiteralParagraph } from "./coreDocument.ts";

const TRANSFER_FIELDS = ["status", "due", "priority"] as const;

/** CCS/1 RULE: Keep permitted metadata in schema spelling; drop unknown values. */
export function validateMarkdownWorkProps(props: Record<string, string>, schema: string | undefined) {
  let fields: Record<string, { type?: string; options?: unknown }> = {};
  try { fields = JSON.parse(schema ?? "{}")?.fields ?? {}; } catch { /* Missing schema permits no select values. */ }
  const valid = { ...props };
  for (const key of ["status", "priority"]) {
    delete valid[key];
    const value = props[key]?.trim();
    const field = fields[key];
    if (!value || !field) continue;
    if (Array.isArray(field.options)) {
      const option = field.options.find((item) => typeof item === "string" && item.toLowerCase() === value.toLowerCase());
      if (typeof option === "string") valid[key] = option;
    } else if (field.type === "text") {
      valid[key] = value;
    }
  }
  return valid;
}

/** CCS/1 RULE: Notible frontmatter uses JSON string scalars, which are valid YAML. */
export function objectToMarkdown(object: { type: string; title: string; content: string; props: string }): string {
  const header: string[] = [];
  if (object.type === "task" || object.type === "issue") {
    header.push("---", "notible: 1", `type: ${JSON.stringify(object.type)}`);
    let props: Record<string, unknown> | null = null;
    try { props = JSON.parse(object.props); } catch { /* Missing metadata is omitted. */ }
    for (const key of TRANSFER_FIELDS) {
      if (typeof props?.[key] === "string") header.push(`${key}: ${JSON.stringify(props[key])}`);
    }
    header.push("---", "");
  }
  const source = textFromDocument(object.content, true);
  const flat = parseFlatDocument(object.content);
  const body = (flat ? source : textFromDocument(object.content, false, "\n\n") + "\n").replace(/^\u200b{1,2}/gmu, "");
  return [...header, `# ${object.title || "Untitled"}`, "", body].join("\n");
}

export function parseMarkdownTransfer(raw: string, fallbackTitle: string) {
  let lines = raw.replace(/^\uFEFF/u, "").replace(/\r\n/gu, "\n").split("\n");
  let type = "note";
  const props: Record<string, string> = {};
  const end = lines.indexOf("---", 2);
  if (lines[0] === "---" && lines[1] === "notible: 1" && end >= 2 && end <= 6) {
    const metadata = new Map<string, string>();
    for (const line of lines.slice(2, end)) {
      const separator = line.indexOf(": ");
      if (separator < 0) continue;
      try {
        const value: unknown = JSON.parse(line.slice(separator + 2));
        if (typeof value === "string") metadata.set(line.slice(0, separator), value);
      } catch { /* Ignore malformed values. */ }
    }
    const kind = metadata.get("type");
    if (kind === "task" || kind === "issue") {
      type = kind;
      for (const key of TRANSFER_FIELDS) {
        const value = metadata.get(key);
        if (value !== undefined) props[key] = value;
      }
    }
    lines = lines.slice(end + 1);
    while (lines[0] === "") lines.shift();
  }
  const titled = lines[0]?.startsWith("# ");
  const title = titled ? lines[0].slice(2).trim() : fallbackTitle;
  let fence: string | undefined;
  const body = (titled ? lines.slice(lines[1] === "" ? 2 : 1) : lines).map((line) => {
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
  }).join("\n");
  return { type, title, body, props };
}
