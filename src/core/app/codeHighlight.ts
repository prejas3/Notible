const keywords: Record<string, string> = {
  bash: "if then else elif fi for in do done case esac function export source echo printf cd sudo",
  cpp: "class struct return if else for while int void auto const namespace using include",
  go: "package import func type struct var const return if else for range go defer",
  java: "package import class interface public private static void return new final",
  javascript: "const let var function return if else for while async await import export from class new throw",
  json: "true false null",
  php: "function class public private return echo if else foreach new use namespace",
  python: "def class return if elif else for in while import from as with async await yield pass print True False None",
  rust: "fn let mut pub impl struct enum match use mod return if else for in",
  sql: "select from where join on as with recursive insert into values update set delete create alter drop table view index group by order having limit union and or null not distinct asc desc",
  typescript: "const let var function return if else async await import export from interface type class extends implements readonly string number boolean void unknown never",
  yaml: "true false null",
};

const hashComments = new Set(["bash", "php", "python", "yaml"]);
const slashComments = new Set(["cpp", "css", "go", "java", "javascript", "php", "rust", "typescript"]);

export function codeTokens(language: string, text: string) {
  if (!(Object.prototype.hasOwnProperty.call(keywords, language) || language === "css" || language === "html")) return [];
  const comments = language === "html" ? /<!--[\s\S]*?-->/.source
    : language === "sql" ? /--[^\n]*|\/\*[\s\S]*?\*\//.source
    : hashComments.has(language) ? /#[^\n]*/.source
    : slashComments.has(language) ? /\/\*[^]*?\*\/|\/\/[^\n]*/.source : "(?!)";
  const structural = language === "html" ? /<\/?[\w-]+|\/?>/.source
    : language === "css" || language === "yaml" ? /[\w.-]+(?=\s*:)/.source : "(?!)";
  const words = keywords[language]?.split(" ").join("|") ?? "(?!)";
  const literals = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b/.source;
  const pattern = new RegExp(`(${comments})|(${literals})|(${structural}|\\b(?:${words})\\b)`, language === "sql" ? "giu" : "gu");
  return Array.from(text.matchAll(pattern), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    kind: match[1] ? "comment" : match[2] ? "literal" : "keyword",
  }));
}

/** CCS/1 WHY: Highlight ranges leave the editable source and caret intact. */
export function highlightEditorCode(root: HTMLElement) {
  if (typeof Highlight === "undefined" || !globalThis.CSS?.highlights) return;
  const registry = CSS.highlights;
  const added: [Highlight, StaticRange][] = [];
  for (const code of root.querySelectorAll("pre.core-code-block[data-lang] > code")) {
    const text = code.textContent ?? "";
    if (text.length > 50_000) continue;
    const tokens = codeTokens(code.parentElement?.dataset.lang ?? "", text);
    if (!tokens.length) continue;
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode() as Text | null;
    let offset = 0;
    for (const token of tokens) {
      while (node && offset + node.length <= token.start) {
        offset += node.length;
        node = walker.nextNode() as Text | null;
      }
      if (!node) break;
      const startContainer = node;
      const startOffset = token.start - offset;
      while (node && offset + node.length < token.end) {
        offset += node.length;
        node = walker.nextNode() as Text | null;
      }
      if (!node) break;
      const range = new StaticRange({ startContainer, startOffset, endContainer: node, endOffset: token.end - offset });
      const name = `core-code-${token.kind}`;
      let highlight = registry.get(name);
      if (!highlight) {
        highlight = new Highlight();
        registry.set(name, highlight);
      }
      highlight.add(range);
      added.push([highlight, range]);
    }
  }
  return () => { for (const [highlight, range] of added) highlight.delete(range); };
}
