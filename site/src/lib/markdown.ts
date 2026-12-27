import path from "node:path";
import { Marked, type Token, type Tokens } from "marked";
import { href } from "./url.ts";
import { site } from "./data.ts";

export function slugify(text: string) {
  return text.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s/g, "-");
}

/** Map a repo-relative markdown path to a site route, or null if the site doesn't publish it. */
export function routeForRepoPath(rel: string): string | null {
  const r = rel.replace(/\\/g, "/").replace(/^\.\//, "");
  let m: RegExpMatchArray | null;
  if ((m = r.match(/^deep-dives\/([^/]+)\.md$/))) return href(`deep-dives/${m[1]}/`);
  if ((m = r.match(/^research\/([^/]+)\.md$/))) return href(`research/${m[1]}/`);
  if (/^scenarios\/(README\.md)?$/i.test(r) || r === "scenarios") return href("scenarios/");
  if (r.startsWith("scenarios/")) {
    const sc = site().scenarios.find(s => s.narrativePath.replace(/^\.\//, "") === r);
    if (sc) return href(`scenarios/${sc.id}/`);
  }
  if (r === "docs/PLAN.md") return href("methodology/");
  if (r === "deep-dives" || r === "deep-dives/") return href("deep-dives/");
  return null;
}

/** Repository URL for files the site doesn't render (set REPO_URL, e.g. https://github.com/org/repo). */
function repoUrl(rel: string) {
  const base = process.env.REPO_URL?.replace(/\/$/, "");
  return base ? `${base}/blob/${process.env.REPO_BRANCH || "main"}/${rel}` : null;
}

function rewriteHref(raw: string, fromRel: string | null): string | null {
  if (/^(https?:|mailto:|#)/i.test(raw)) return raw;
  if (raw.startsWith("/")) return href(raw);
  if (!fromRel) return raw;
  const [p, hash] = raw.split("#");
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), p));
  const route = routeForRepoPath(target) ?? repoUrl(target);
  return route ? route + (hash ? `#${hash}` : "") : null;
}

export interface Rendered { title: string | null; html: string }

/**
 * Render markdown to HTML. Strips the first H1 (returned as `title`), adds heading ids,
 * and rewrites relative links between repo markdown files to site routes. Links to files the
 * site doesn't publish become plain text unless REPO_URL is set.
 */
export function renderMarkdown(md: string, opts: { fromRel?: string | null; keepTitle?: boolean; demote?: boolean } = {}): Rendered {
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading(this: { parser: { parseInline(t: Token[]): string } }, { tokens, depth }: Tokens.Heading) {
        const inner = this.parser.parseInline(tokens);
        const d = opts.demote ? Math.min(depth + 1, 6) : depth;
        return `<h${d} id="${slugify(inner)}">${inner}</h${d}>\n`;
      },
      link(this: { parser: { parseInline(t: Token[]): string } }, { href: h, title, tokens }: Tokens.Link) {
        const inner = this.parser.parseInline(tokens);
        if (!h) return `<span class="dead-link">${inner}</span>`;
        const ext = /^https?:/i.test(h);
        return `<a href="${h}"${title ? ` title="${title}"` : ""}${ext ? ` rel="noopener"` : ""}>${inner}</a>`;
      },
      table(this: unknown, token: Tokens.Table) {
        // Wrap tables so wide ones scroll horizontally instead of overflowing the column.
        const self = this as { parser: { parseInline(t: Token[]): string } };
        const cell = (c: Tokens.TableCell, tag: string) => `<${tag}${c.align ? ` style="text-align:${c.align}"` : ""}>${self.parser.parseInline(c.tokens)}</${tag}>`;
        const head = `<tr>${token.header.map(c => cell(c, "th")).join("")}</tr>`;
        const rows = token.rows.map(r => `<tr>${r.map(c => cell(c, "td")).join("")}</tr>`).join("");
        return `<div class="table-wrap"><table><thead>${head}</thead><tbody>${rows}</tbody></table></div>\n`;
      },
    },
  });
  const tokens = marked.lexer(md);
  let title: string | null = null;
  const firstIdx = tokens.findIndex(t => t.type !== "space");
  const first = tokens[firstIdx];
  if (!opts.keepTitle && first && first.type === "heading" && (first as Tokens.Heading).depth === 1) {
    title = (first as Tokens.Heading).text.replace(/\*\*|__|`/g, "");
    tokens.splice(firstIdx, 1);
  }
  marked.walkTokens(tokens, t => {
    if (t.type === "link") {
      const l = t as Tokens.Link;
      l.href = rewriteHref(l.href, opts.fromRel ?? null) ?? "";
    }
  });
  return { title, html: marked.parser(tokens) };
}

/** Split a markdown document into "## " sections keyed by heading text. */
export function sections(md: string): { heading: string; body: string }[] {
  const out: { heading: string; body: string }[] = [];
  let cur: { heading: string; lines: string[] } | null = null;
  let inFence = false;
  for (const line of md.split("\n")) {
    if (/^```/.test(line)) inFence = !inFence;
    const m = !inFence && line.match(/^##\s+(.+)$/);
    if (m) { if (cur) out.push({ heading: cur.heading, body: cur.lines.join("\n") }); cur = { heading: m[1].trim(), lines: [] }; }
    else if (cur) cur.lines.push(line);
  }
  if (cur) out.push({ heading: cur.heading, body: cur.lines.join("\n") });
  return out;
}

/** Plain-text excerpt from markdown (first n characters of prose). */
export function excerpt(md: string, n = 280) {
  const text = md.replace(/^#+\s.*$/gm, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*|__|`/g, "").replace(/^[-*]\s+/gm, "").replace(/\s+/g, " ").trim();
  return text.length > n ? text.slice(0, n).replace(/\s\S*$/, "") + "…" : text;
}
