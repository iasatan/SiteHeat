export const MAX_SITE_MEASURE_BYTES = 20 * 1024 * 1024;
const EPS = 0.001;
const MAX_EDGES = 1000;

const text = value => typeof value === "string";
const id = value => text(value) && value.trim() !== "";
const dimension = value => Number.isFinite(value) && value > 0;
const point = value => value && Number.isFinite(value.xMeters) && Number.isFinite(value.yMeters);
const xy = ({ xMeters, yMeters }) => ({ x: xMeters, y: yMeters });
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const near = (a, b) => distance(a, b) <= EPS;

function projection(p, a, b) {
  const length = distance(a, b);
  const dx = (b.x - a.x) / length;
  const dy = (b.y - a.y) / length;
  return { along: (p.x - a.x) * dx + (p.y - a.y) * dy, across: (p.y - a.y) * dx - (p.x - a.x) * dy };
}

function overlaps(a, b) {
  const p = projection(b.start, a.start, a.end);
  const q = projection(b.end, a.start, a.end);
  return Math.abs(p.across) <= EPS && Math.abs(q.across) <= EPS &&
    Math.min(distance(a.start, a.end), Math.max(p.along, q.along)) - Math.max(0, Math.min(p.along, q.along)) > EPS;
}

function crosses(a, b) {
  const intersects = (left, right) => {
    const p = projection(right.start, left.start, left.end);
    const q = projection(right.end, left.start, left.end);
    return (p.across < -EPS && q.across > EPS) || (q.across < -EPS && p.across > EPS);
  };
  return intersects(a, b) && intersects(b, a);
}

function normalizeRoom(source) {
  const issues = [];
  const issue = (code, entityId) => issues.push({ code, entityId });
  const room = { id: source.id, name: source.name, heightM: null, outline: [], walls: [], openings: [], issues };
  if (!dimension(source.heightMeters)) issue("roomHeight");
  else room.heightM = source.heightMeters;
  if ([source.points, source.walls, source.doors, source.windows].some(items => !Array.isArray(items))) {
    issue("roomArrays");
    return room;
  }
  if (source.points.length > MAX_EDGES || source.walls.length + source.doors.length + source.windows.length > MAX_EDGES) {
    issue("roomSize");
    return room;
  }
  const outline = source.points.every(point) ? source.points.map(xy) : [];
  const edges = outline.map((start, i) => ({ start, end: outline[(i + 1) % outline.length] }));
  const area = edges.reduce((sum, { start, end }) => sum + start.x * end.y - start.y * end.x, 0) / 2;
  if (outline.length < 3 || !Number.isFinite(area) || Math.abs(area) <= EPS ** 2 ||
    edges.some(({ start, end }) => near(start, end)) ||
    edges.some((edge, i) => edges.slice(i + 1).some(other => crosses(edge, other) || overlaps(edge, other))) ||
    outline.some((p, i) => outline.slice(i + 1).some(q => near(p, q)))) {
    issue("outline");
  } else {
    room.outline = outline;
  }

  const walls = new Map();
  for (const wall of source.walls) {
    if (!wall || !id(wall.id) || walls.has(wall.id)) {
      issue("wallId", wall?.id);
      continue;
    }
    if (!point(wall.start) || !point(wall.end)) {
      issue("wallPoints", wall.id);
      continue;
    }
    const start = xy(wall.start);
    const end = xy(wall.end);
    const lengthM = distance(start, end);
    if (!Number.isFinite(lengthM) || lengthM <= EPS) {
      issue("wallPoints", wall.id);
      continue;
    }
    const thicknessM = dimension(wall.thicknessMeters) ? wall.thicknessMeters : null;
    if (thicknessM === null) issue("thickness", wall.id);
    const measuredLengthM = dimension(wall.lengthMeters) ? wall.lengthMeters : null;
    if (wall.lengthMeters !== undefined &&
      (measuredLengthM === null || Math.abs(measuredLengthM - lengthM) > EPS)) issue("wallLength", wall.id);
    walls.set(wall.id, { id: wall.id, start, end, lengthM, thicknessM, measuredLengthM });
  }
  room.walls = [...walls.values()];
  const openingIds = new Set();
  for (const [kind, items] of [["door", source.doors], ["window", source.windows]]) {
    for (const opening of items) {
      if (!opening || !id(opening.id) || openingIds.has(opening.id)) {
        issue("openingId", opening?.id);
        continue;
      }
      openingIds.add(opening.id);
      const wall = walls.get(opening.wallId);
      const split = opening.rightWallId !== undefined;
      const right = split ? walls.get(opening.rightWallId) : null;
      if (!wall || (split && (!right || wall === right))) {
        issue("openingWall", opening.id);
        continue;
      }
      const { widthMeters: widthM, offsetMeters: offset } = opening;
      if (!dimension(widthM) || widthM <= EPS || !Number.isFinite(offset) || offset < 0 ||
        (!split && offset + widthM > wall.lengthM + EPS)) {
        issue("openingWidth", opening.id);
        continue;
      }
      const at = meters => ({
        x: wall.start.x + (wall.end.x - wall.start.x) * meters / wall.lengthM,
        y: wall.start.y + (wall.end.y - wall.start.y) * meters / wall.lengthM,
      });
      if (split) {
        const gap = projection(right.start, wall.start, wall.end);
        const continuation = projection(right.end, wall.start, wall.end);
        if (Math.abs(distance(wall.end, right.start) - widthM) > EPS) {
          issue("openingGap", opening.id);
          continue;
        }
        if (Math.abs(gap.across) > EPS || Math.abs(continuation.across) > EPS ||
          gap.along <= wall.lengthM || continuation.along <= gap.along) issue("openingAlignment", opening.id);
      }
      const heightM = opening.heightMeters === undefined
        ? (kind === "door" ? 2.1 : 1.2)
        : dimension(opening.heightMeters) ? opening.heightMeters : null;
      const sillM = kind === "door" ? 0 :
        Number.isFinite(opening.sillHeightMeters) && opening.sillHeightMeters >= 0 ? opening.sillHeightMeters : null;
      if (heightM === null || (room.heightM !== null && heightM > room.heightM)) issue("openingHeight", opening.id);
      if (kind === "window" && (sillM === null ||
        (heightM !== null && room.heightM !== null && sillM + heightM > room.heightM))) {
        issue("windowSill", opening.id);
      }
      room.openings.push({
        id: opening.id, kind, wallId: wall.id, rightWallId: right?.id ?? null,
        start: split ? wall.end : at(offset), end: split ? right.start : at(offset + widthM),
        widthM, heightM, sillM,
      });
    }
  }

  // A split opening is part of the perimeter even though no wall is stored in the gap.
  const perimeter = [...room.walls, ...room.openings.filter(opening => opening.rightWallId !== null)];
  if (!perimeter.length || perimeter.some(({ start, end }) => [start, end].some(p =>
    perimeter.reduce((count, edge) => count + Number(near(p, edge.start)) + Number(near(p, edge.end)), 0) !== 2))) {
    issue("wallConnections");
  }
  if (perimeter.some((edge, i) => perimeter.slice(i + 1).some(other => crosses(edge, other) || overlaps(edge, other)))) {
    issue("wallOverlap");
  }
  if (room.outline.length) {
    const spans = perimeter.map(({ start, end }) => edges.findIndex(edge =>
      [start, end].every(p => {
        const pos = projection(p, edge.start, edge.end);
        return Math.abs(pos.across) <= EPS && pos.along >= -EPS && pos.along <= distance(edge.start, edge.end) + EPS;
      })));
    if (spans.includes(-1) || edges.some((edge, index) => !spans.includes(index))) issue("wallOutline");
  }
  if (room.openings.some((opening, i) => room.openings.slice(i + 1).some(other => overlaps(opening, other)))) {
    issue("openingOverlap");
  }
  return room;
}

function entities(items, visit) {
  if (!Array.isArray(items)) throw new Error("smStructure");
  const ids = new Set();
  return items.map(item => {
    if (!item || !id(item.id) || !text(item.name) || ids.has(item.id)) throw new Error("smStructure");
    ids.add(item.id);
    return visit(item);
  });
}

export function normalizeSiteMeasure(file) {
  if (file?.format !== "sitemeasure-project" || file.formatVersion !== 1 || file.project?.schemaVersion !== 1) {
    throw new Error("smVersion");
  }
  const { project } = file;
  if (!id(project.id) || !text(project.name) || !text(file.applicationVersion) ||
    !text(file.exportedAt) || !Number.isFinite(Date.parse(file.exportedAt)) ||
    !["metric", "imperial"].includes(project.preferredUnits)) throw new Error("smStructure");
  const buildings = entities(project.buildings, building => ({
    id: building.id, name: building.name,
    floors: entities(building.floors, floor => {
      if (!Number.isSafeInteger(floor.level)) throw new Error("smStructure");
      return { id: floor.id, name: floor.name, level: floor.level, rooms: entities(floor.rooms, normalizeRoom) };
    }),
  }));
  if (!buildings.some(building => building.floors.some(floor => floor.rooms.length))) throw new Error("smEmpty");
  return { sourceProjectId: project.id, name: project.name, buildings };
}
