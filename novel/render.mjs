/**
 * Tiny Markdown renderer for the opening reader.
 * Supports the subset used by the three source files: headings, paragraphs,
 * lists, blockquotes, fenced-free inline code, bold, horizontal rules.
 */

export function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderInline(text) {
  const escaped = escapeHtml(text);
  return escaped
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

function isBlank(line) {
  return line.trim() === "";
}

function headingMatch(line) {
  return /^(#{1,3})\s+(.+)$/.exec(line);
}

function listMatch(line) {
  return /^(\s*)([-*]|\d+\.)\s+(.+)$/.exec(line);
}

function isHr(line) {
  return /^---+$/.test(line.trim());
}

function isQuote(line) {
  return /^>\s?/.test(line);
}

export function renderMarkdown(markdown) {
  const lines = String(markdown).replaceAll("\r\n", "\n").split("\n");
  const html = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (isBlank(line)) {
      i += 1;
      continue;
    }

    if (isHr(line)) {
      html.push("<hr>");
      i += 1;
      continue;
    }

    const heading = headingMatch(line);
    if (heading) {
      const level = heading[1].length;
      html.push(`<h${level}>${renderInline(heading[2].trim())}</h${level}>`);
      i += 1;
      continue;
    }

    if (isQuote(line)) {
      const quote = [];
      while (i < lines.length && isQuote(lines[i])) {
        quote.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      html.push(`<blockquote><p>${renderInline(quote.join(" "))}</p></blockquote>`);
      continue;
    }

    const firstItem = listMatch(line);
    if (firstItem) {
      const ordered = /^\d+\./.test(firstItem[2]);
      const tag = ordered ? "ol" : "ul";
      const items = [];
      while (i < lines.length) {
        const item = listMatch(lines[i]);
        if (!item) break;
        const itemOrdered = /^\d+\./.test(item[2]);
        if (itemOrdered !== ordered) break;
        const parts = [item[3].trimEnd()];
        i += 1;
        while (
          i < lines.length &&
          !isBlank(lines[i]) &&
          !listMatch(lines[i]) &&
          !headingMatch(lines[i]) &&
          !isHr(lines[i]) &&
          /^\s+\S/.test(lines[i])
        ) {
          parts.push(lines[i].trim());
          i += 1;
        }
        items.push(`<li>${parts.map((part) => renderInline(part)).join("<br>")}</li>`);
      }
      html.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }

    const para = [];
    while (
      i < lines.length &&
      !isBlank(lines[i]) &&
      !isHr(lines[i]) &&
      !headingMatch(lines[i]) &&
      !listMatch(lines[i]) &&
      !isQuote(lines[i])
    ) {
      para.push(lines[i]);
      i += 1;
    }
    html.push(`<p>${para.map((part) => renderInline(part)).join("<br>")}</p>`);
  }

  return html.join("\n");
}
