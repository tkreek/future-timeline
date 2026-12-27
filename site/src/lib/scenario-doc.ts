import { readRepoFile, type Scenario } from "./data.ts";
import { renderMarkdown } from "./markdown.ts";
export { renderMarkdown };

/** Rendered scenario narrative (scenarios/*.md), H1 stripped. */
export function narrativeHtml(sc: Scenario): string | null {
  const rel = sc.narrativePath.replace(/^\.\//, "");
  const md = readRepoFile(rel);
  return md ? renderMarkdown(md, { fromRel: rel }).html : null;
}
/** The prose after the table in scenarios/README.md (e.g. notes on overlap), if any. */
export function readmeNote(): string | null {
  const md = readRepoFile("scenarios/README.md");
  if (!md) return null;
  const tail = md.split(/\n(?!\|)/).filter(l => l.trim() && !l.startsWith("|") && !l.startsWith("#"));
  const last = tail.at(-1);
  return last && !/lenses for stress-testing/.test(last) ? renderMarkdown(last, { fromRel: "scenarios/README.md" }).html : null;
}
