const SVG = "http://www.w3.org/2000/svg";

function svgNode(name, attributes) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

export function renderPlanRoom(svg, room) {
  svg.replaceChildren();
  const segments = [...room.walls, ...room.openings];
  const points = [...room.outline, ...segments.flatMap(({ start, end }) => [start, end])];
  if (!points.length) {
    svg.setAttribute("hidden", "");
    return;
  }
  svg.removeAttribute("hidden");
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const width = Math.max(...xs) - minX;
  const height = Math.max(...ys) - minY;
  const span = Math.max(width, height, 0.1);
  const pad = span * 0.08;
  svg.setAttribute("viewBox", `${minX - pad} ${minY - pad} ${width + 2 * pad} ${height + 2 * pad}`);
  if (room.outline.length) {
    svg.append(svgNode("polygon", { points: room.outline.map(p => `${p.x},${p.y}`).join(" "), class: "plan-outline" }));
  }
  for (const { start, end, kind } of segments) {
    svg.append(svgNode("line", {
      x1: start.x, y1: start.y, x2: end.x, y2: end.y, class: `plan-${kind ?? "wall"}`,
    }));
  }
}

export function renderPlanPreview(container, geometry, t) {
  container.replaceChildren();
  const label = document.createElement("label");
  label.className = "field";
  label.textContent = t("smRoom");
  const picker = document.createElement("select");
  label.append(picker);
  const rooms = [];
  for (const building of geometry.buildings) {
    for (const floor of building.floors) {
      for (const room of floor.rooms) {
        const option = document.createElement("option");
        option.value = rooms.length;
        option.textContent = `${building.name} / ${floor.name} / ${room.name}`;
        if (room.issues.length) option.textContent += ` (${room.issues.length})`;
        picker.append(option);
        rooms.push(room);
      }
    }
  }

  const svg = svgNode("svg", { class: "plan-drawing", role: "img" });
  const count = document.createElement("p");
  const legend = document.createElement("p");
  legend.className = "section-note";
  legend.textContent = t("smLegend");
  const issues = document.createElement("ul");
  issues.className = "plan-issues";
  container.append(count, label, svg, legend, issues);
  count.textContent = `${t("smRooms")}: ${rooms.length} · ${t("smIssues")}: ${rooms.reduce((sum, room) => sum + room.issues.length, 0)}`;
  function update() {
    const room = rooms[Number(picker.value)];
    svg.setAttribute("aria-label", `${t("smRoom")}: ${room.name}`);
    renderPlanRoom(svg, room);
    issues.replaceChildren();
    for (const issue of room.issues) {
      const item = document.createElement("li");
      item.textContent = t(`smIssue_${issue.code}`);
      if (typeof issue.entityId === "string") item.textContent += ` (${issue.entityId})`;
      issues.append(item);
    }
  }
  picker.addEventListener("change", update);
  update();
}
