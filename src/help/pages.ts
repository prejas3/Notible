import { HELP_ORDER } from "./index.ts";
import { parsePage, splitSections, type HelpPage } from "./parse.ts";

function buildHelp(raw: Record<string, string>) {
  const pages = new Map<string, HelpPage>();
  for (const text of Object.values(raw)) {
    const page = parsePage(text);
    pages.set(page.id, page);
  }
  // Resolve search ties in table-of-contents order.
  const sections = HELP_ORDER.flatMap((id) => {
    const page = pages.get(id);
    return page ? splitSections(page) : [];
  });
  return { pages, sections };
}

const english = buildHelp(import.meta.glob<string>("./pages/*.md", { query: "?raw", import: "default", eager: true }));
const polish = buildHelp(import.meta.glob<string>("./pages/pl/*.md", { query: "?raw", import: "default", eager: true }));

export function helpFor(language: string) {
  return language === "pl" ? polish : english;
}
