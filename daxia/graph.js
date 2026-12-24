/**
 * Draw a simple SVG knowledge graph. Dashed edges are undecided relations.
 * No layout library: positions are fixed so the page stays readable.
 */

const NS = "http://www.w3.org/2000/svg";

/**
 * @param {SVGElement} svg
 * @param {string} name
 * @param {Record<string, string>} attrs
 */
function add(svg, name, attrs) {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, value);
  }
  svg.append(node);
  return node;
}

/**
 * @param {{ nodes: Array<{id: string, label: string, x: number, y: number, undecided?: boolean}>, edges: Array<{from: string, to: string, label: string, undecided?: boolean}>, width: number, height: number }} graph
 * @returns {SVGSVGElement}
 */
export function renderGraph(graph) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${graph.width} ${graph.height}`);
  svg.setAttribute("role", "img");
  svg.classList.add("knowledge-graph");

  const byId = new Map(graph.nodes.map((node) => [node.id, node]));

  for (const edge of graph.edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) continue;
    add(svg, "line", {
      x1: String(from.x),
      y1: String(from.y),
      x2: String(to.x),
      y2: String(to.y),
      class: edge.undecided ? "edge undecided" : "edge",
    });
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy) || 1;
    const label = add(svg, "text", {
      x: String((from.x + to.x) / 2 - (dy / length) * 12),
      y: String((from.y + to.y) / 2 + (dx / length) * 12),
      class: edge.undecided ? "edge-label undecided" : "edge-label",
    });
    label.textContent = edge.label;
  }

  for (const node of graph.nodes) {
    add(svg, "circle", {
      cx: String(node.x),
      cy: String(node.y),
      r: "28",
      class: node.undecided ? "node undecided" : "node",
    });
    const label = add(svg, "text", {
      x: String(node.x),
      y: String(node.y + 46),
      class: "node-label",
    });
    label.textContent = node.label;
  }

  return svg;
}
