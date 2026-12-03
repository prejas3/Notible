/** CCS/1 RULE: Empty fence enables detection. A named fence, including text, is authoritative. */
export function detectCodeLanguage(source: string, language = ""): string {
  if (language) return language;
  const text = source.replaceAll("\u200b", "").trim();
  const sql = text.replace(/^(?:(?:--[^\n]*|\/\*[\s\S]*?\*\/)\s*)+/u, "");
  if (/^(?:select\s+[\s\S]+?(?:\bfrom\s+\S|;\s*$)|insert\s+into\s+\S|update\s+\S+\s+set\b|delete\s+from\s+\S|(?:create|alter|drop)\s+(?:table|view|index)\s+\S|with\s+(?:recursive\s+)?\w+\s*(?:\([^)]*\)\s*)?as\s*\()/iu.test(sql)) return "sql";
  if (text.startsWith("{") || text.startsWith("[")) {
    try { JSON.parse(text); return "json"; } catch { /* An incomplete document can still match another language. */ }
  }
  if (/^<\?php\b/u.test(text)) return "php";
  if (/^<!doctype\s+html\b/iu.test(text) || /^\s*<[a-z][\w-]*(?:\s+[^<>]*)?\s*(?:\/>|>[\s\S]*<\/[a-z][\w-]*\s*>)\s*$/imu.test(text) || /^<(?:br|hr|img|input|meta|link)\b[^<>]*>$/iu.test(text)) return "html";
  if (/^#![^\n]*\b(?:bash|sh|zsh)\b/u.test(text)) return "bash";
  if (/^#![^\n]*\bpython\d*\b/u.test(text) || /^\s*(?:(?:async\s+)?def\s+\w+\s*\([^\n]*\)\s*(?:->[^:\n]+)?\s*:|from\s+[.\w]+\s+import\s+\w+|print\s*\()/mu.test(text)) return "python";
  if (/^\s*(?:package\s+main|func\s+\w+\s*\()/mu.test(text)) return "go";
  if (/^\s*fn\s+\w+\s*\(.*\)\s*(?:->|\{)|\blet\s+mut\b/mu.test(text)) return "rust";
  if (/^\s*#include\s*[<"]|\bstd::\w+/mu.test(text)) return "cpp";
  if (/\bpublic\s+(?:static\s+)?(?:class|void)\b|System\.out\.println/u.test(text)) return "java";
  if (/^\s*\$\w+\s*=[^=\n]*;\s*$/mu.test(text)) return "php";
  if (/\b(?:interface\s+\w+\s*(?:extends\s+[^{}]+)?\{|type\s+\w+\s*=|(?:const|let|var)\s+\w+\s*:\s*[\w{\[])|\)\s*:\s*\w+(?:\[\])?\s*(?:\{|=>)/u.test(text)) return "typescript";
  if (/\b(?:function\s*\w*\s*\(|(?:const|let|var)\s+[\w$]+\s*=|console\.(?:log|warn|error)\s*\()|(?:\([^\n]*\)|\w+)\s*=>/u.test(text)) return "javascript";
  if (/(?:^|[\n}])\s*(?:[.#]?[\w-]+|:[\w-]+)[^{};\n]*\{\s*[\w-]+\s*:[^{}]+\}/u.test(text)) return "css";
  if (/^(?:\$\s+\w+|sudo\s+\w+|(?:echo|printf)\s+["']|(?:cd|ls|mkdir|rm|cp|mv|grep|curl|chmod)\s+(?:-[\w-]+\b|[~./])|export\s+\w+=|(?:for|if)\b[^\n]*;\s*(?:do|then)\b)/mu.test(text)) return "bash";
  const yamlLines = text.split("\n").filter((line) => !/^\s*(?:#.*)?$/u.test(line));
  const mapping = /^\s*(?:-\s+)?[\w.-]+:(?:[ \t]+.*)?$/u;
  if (yamlLines.some((line) => mapping.test(line)) &&
      yamlLines.every((line) => mapping.test(line) || /^\s*-\s+\S|^(?:---|\.\.\.)$/u.test(line)) &&
      (yamlLines.length > 1 || /:\s+(?:true|false|null|\d+(?:\.\d+)?)$/u.test(text))) return "yaml";
  return "";
}
