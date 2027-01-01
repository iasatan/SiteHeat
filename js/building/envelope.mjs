import { planRooms } from "./model.mjs";

// SiteMeasure can store one physical wall as several segments joined by openings.
export function exteriorAreas(room, wallId, placement) {
  const height = placement?.height ?? room.heightM;
  if (!Number.isFinite(height) || height <= 0 || !room.outline.length ||
      room.issues.some(note => ["wallConnections", "wallOutline", "wallOverlap", "openingOverlap",
        "openingWall", "openingWidth", "openingGap", "openingId", "wallId", "wallPoints"].includes(note.code))) {
    throw new Error("areaUnresolved");
  }

  const walls = new Map(room.walls.map(wall => [wall.id, wall]));
  if (!walls.has(wallId)) throw new Error("areaUnresolved");
  const members = new Set([wallId]);
  const split = room.openings.filter(o => o.rightWallId !== null);
  for (let size = 0; size !== members.size;) {
    size = members.size;
    for (const o of split) {
      if (members.has(o.wallId) || members.has(o.rightWallId)) {
        members.add(o.wallId);
        members.add(o.rightWallId);
      }
    }
  }
  let opaque = [...members].reduce((sum, id) => sum + walls.get(id)?.lengthM * height, 0);
  const openings = [];
  for (const o of room.openings.filter(o => members.has(o.wallId))) {
    const override = placement?.openings && Object.hasOwn(placement.openings, o.id) ? placement.openings[o.id] : undefined;
    const openingHeight = override?.height ?? o.heightM;
    const sill = o.kind === "door" ? 0 : override?.sill ?? o.sillM;
    if (![o.widthM, openingHeight, sill].every(Number.isFinite) || o.widthM <= 0 || openingHeight <= 0 ||
        sill < 0 || sill + openingHeight > height ||
        room.issues.some(note => note.code === "openingAlignment" && note.entityId === o.id)) {
      throw new Error("areaUnresolved");
    }
    if (o.rightWallId !== null) opaque += o.widthM * height;
    const areaM2 = o.widthM * openingHeight;
    opaque -= areaM2;
    openings.push({ id: o.id, kind: o.kind, areaM2 });
  }
  if (!Number.isFinite(opaque) || opaque < 0) throw new Error("areaUnresolved");
  return { wallIds: [...members].sort(), opaque, openings };
}

export function syncExteriorAreas(project) {
  const { boundaries, siteMeasureGeometry, layout } = project.building;
  const rooms = new Map(siteMeasureGeometry ? planRooms(siteMeasureGeometry).map(ref => [ref.key, ref.room]) : []);
  const groups = new Map();
  let changed = false;
  for (const boundary of boundaries) {
    if (boundary.geometrySurface === undefined) continue;
    const source = boundary.geometrySource;
    if (!groups.has(source)) {
      let areas = null;
      try {
        const parsed = JSON.parse(source);
        const room = Array.isArray(parsed) && rooms.get(parsed[0]);
        if (room && Array.isArray(parsed[1]) && parsed[1].length) {
          const result = exteriorAreas(room, parsed[1][0], layout?.rooms?.[parsed[0]]);
          if (JSON.stringify(result.wallIds) === JSON.stringify(parsed[1])) areas = result;
        }
      } catch (error) {
        if (!(error instanceof SyntaxError) && error.message !== "areaUnresolved") throw error;
      }
      groups.set(source, areas);
    }
    const areas = groups.get(source);
    const surface = boundary.geometrySurface;
    const area = surface?.kind === "opaque" ? areas?.opaque :
      surface?.kind === "opening" ? areas?.openings.find(opening => opening.id === surface.id)?.areaM2 : null;
    const next = Number.isFinite(area) ? area : null;
    if (boundary.areaM2 !== next) {
      boundary.areaM2 = next;
      changed = true;
    }
  }
  return changed;
}
