export function planRooms(geometry) {
  return geometry.buildings.flatMap(building => building.floors.flatMap(floor => floor.rooms.map(room => ({
    room, floor, building, key: JSON.stringify([building.id, floor.id, room.id]),
    floorKey: JSON.stringify([building.id, floor.id]),
  }))));
}

export function initializeLayout(rooms, layout) {
  const byBuilding = new Map();
  for (const ref of rooms) {
    const floors = byBuilding.get(ref.building.id) ?? new Map();
    const floorRooms = floors.get(ref.floorKey) ?? [];
    floorRooms.push(ref);
    floors.set(ref.floorKey, floorRooms);
    byBuilding.set(ref.building.id, floors);
  }

  let buildingOffset = 0;
  let changed = false;
  for (const floors of byBuilding.values()) {
    const floorWidths = [...floors.values()].map(floorRooms => floorRooms.reduce((width, ref) => {
      const xs = ref.room.outline.map(point => point.x);
      return width + (xs.length ? Math.max(...xs) - Math.min(...xs) : 0) + 1.5;
    }, 0));
    for (const [, floorRooms] of floors) {
      let cursor = buildingOffset;
      for (const { room, key } of floorRooms) {
        const placement = layout.rooms[key] ??= { openings: {} };
        placement.openings ??= {};
        const xs = room.outline.map(point => point.x);
        const ys = room.outline.map(point => point.y);
        const minX = xs.length ? Math.min(...xs) : 0;
        const minY = ys.length ? Math.min(...ys) : 0;
        if (!Number.isFinite(placement.x)) {
          placement.x = cursor - minX;
          changed = true;
        }
        if (!Number.isFinite(placement.y)) {
          placement.y = -minY;
          changed = true;
        }
        if (!Number.isFinite(placement.angle)) {
          placement.angle = 0;
          changed = true;
        }
        cursor += (xs.length ? Math.max(...xs) - minX : 0) + 1.5;
      }
    }
    buildingOffset += Math.max(...floorWidths, 0) + 3;
  }
  if (!layout.autoFloors) {
    layout.autoFloors = {};
    for (const { floorKey } of rooms) {
      if (!Number.isFinite(layout.floors[floorKey])) layout.autoFloors[floorKey] = true;
    }
    changed = true;
  }
  for (const { floorKey } of rooms) {
    if (!Object.hasOwn(layout.floors, floorKey) && !Object.hasOwn(layout.autoFloors, floorKey)) {
      layout.autoFloors[floorKey] = true;
      changed = true;
    }
  }
  if (updateFloorElevations(rooms, layout)) changed = true;
  return changed;
}

export function updateFloorElevations(rooms, layout) {
  const buildings = new Map();
  for (const ref of rooms) {
    const levels = buildings.get(ref.building.id) ?? new Map();
    const levelRooms = levels.get(ref.floor.level) ?? [];
    levelRooms.push(ref);
    levels.set(ref.floor.level, levelRooms);
    buildings.set(ref.building.id, levels);
  }
  let changed = false;
  for (const levels of buildings.values()) {
    const sorted = [...levels.entries()].sort(([a], [b]) => a - b);
    const anchor = sorted.reduce((best, [level], i) =>
      Math.abs(level) < Math.abs(sorted[best][0]) ? i : best, 0);
    const elevation = refs => {
      const manual = refs.find(ref => !layout.autoFloors[ref.floorKey] && Number.isFinite(layout.floors[ref.floorKey]));
      return manual ? layout.floors[manual.floorKey] : layout.floors[refs[0].floorKey];
    };
    const height = refs => {
      const heights = refs.map(({ room, key }) => layout.rooms[key]?.height ?? room.heightM);
      return heights.every(value => Number.isFinite(value) && value > 0) ? Math.max(...heights) : null;
    };
    const set = (refs, value) => {
      for (const { floorKey } of refs) {
        if (layout.autoFloors[floorKey] && layout.floors[floorKey] !== value) {
          layout.floors[floorKey] = value;
          changed = true;
        }
      }
    };
    const anchorRooms = sorted[anchor][1];
    const manualAnchor = anchorRooms.find(ref =>
      !layout.autoFloors[ref.floorKey] && Number.isFinite(layout.floors[ref.floorKey]));
    set(anchorRooms, manualAnchor ? layout.floors[manualAnchor.floorKey] : 0);
    for (let i = anchor + 1; i < sorted.length; i++) {
      const lower = sorted[i - 1][1];
      const z = elevation(lower), h = height(lower);
      set(sorted[i][1], Number.isFinite(z) && h !== null ? z + h + 0.3 : null);
    }
    for (let i = anchor - 1; i >= 0; i--) {
      const current = sorted[i][1];
      const z = elevation(sorted[i + 1][1]), h = height(current);
      set(current, Number.isFinite(z) && h !== null ? z - h - 0.3 : null);
    }
  }
  return changed;
}

function roomTransform(placement, elevation) {
  const angle = placement.angle * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return ({ x, y }, h) => [
    placement.x + x * cos - y * sin,
    placement.y + x * sin + y * cos,
    elevation + h,
  ];
}

export function sensorPosition({ room, key, floorKey }, layout, point) {
  const placement = layout.rooms?.[key], elevation = layout.floors?.[floorKey];
  const height = placement?.height ?? room.heightM;
  if (!placement || !point || ![placement.x, placement.y, placement.angle, elevation, height,
    point.x, point.y, point.z].every(Number.isFinite) || height <= 0 ||
    point.z < 0 || point.z > height || room.outline.length < 3) return null;
  const { x, y } = point;
  let inside = false;
  for (let i = 0, j = room.outline.length - 1; i < room.outline.length; j = i++) {
    const a = room.outline[j], b = room.outline[i];
    const cross = (x - a.x) * (b.y - a.y) - (y - a.y) * (b.x - a.x);
    if (Math.abs(cross) < 1e-8 && x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x) &&
        y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y)) {
      return roomTransform(placement, elevation)(point, point.z);
    }
    if ((a.y > y) !== (b.y > y) && x < a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y)) inside = !inside;
  }
  return inside ? roomTransform(placement, elevation)(point, point.z) : null;
}

export function buildScene(rooms, layout) {
  const faces = [];
  const unresolved = [];
  for (const { room, key, floorKey } of rooms) {
    const placement = layout.rooms?.[key];
    const z = layout.floors?.[floorKey];
    const height = placement?.height ?? room.heightM;
    if (!placement || ![placement.x, placement.y, placement.angle, z, height].every(Number.isFinite) ||
      height <= 0 || !room.outline.length) {
      unresolved.push({ key, wallId: null });
      continue;
    }
    const transform = roomTransform(placement, z);
    const face = (points, kind, wallId = null) => faces.push({ points, kind, key, floorKey, wallId });
    face(room.outline.map(p => transform(p, 0)), "floor");
    face(room.outline.map(p => transform(p, height)), "ceiling");
    const hosts = room.walls.map(wall => ({
      ...wall, thicknessM: placement.walls?.[JSON.stringify(wall.id)] ?? wall.thicknessM,
      cuts: room.openings.filter(o => o.wallId === wall.id && o.rightWallId === null),
    }));
    const wallsById = new Map(hosts.map(wall => [wall.id, wall]));
    for (const opening of room.openings.filter(o => o.rightWallId !== null)) {
      const left = wallsById.get(opening.wallId);
      const right = wallsById.get(opening.rightWallId);
      if (left?.thicknessM !== right?.thicknessM) {
        unresolved.push({ key, wallId: opening.wallId });
        continue;
      }
      hosts.push({ ...opening, id: opening.wallId, thicknessM: left?.thicknessM, cuts: [opening] });
    }
    for (const wall of hosts) {
      const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
      const dx = (wall.end.x - wall.start.x) / length;
      const dy = (wall.end.y - wall.start.y) / length;
      const cuts = wall.cuts.map(o => {
        const choice = placement.openings && Object.hasOwn(placement.openings, o.id) ? placement.openings[o.id] : undefined;
        const bottom = o.kind === "door" ? 0 : choice?.sill ?? o.sillM;
        const top = bottom + (choice?.height ?? o.heightM ?? NaN);
        const left = (o.start.x - wall.start.x) * dx + (o.start.y - wall.start.y) * dy;
        const right = left + o.widthM;
        return { left: Math.max(0, left), right: Math.min(length, right), bottom, top };
      }).sort((a, b) => a.left - b.left);
      if (!Number.isFinite(wall.thicknessM) || !(wall.thicknessM > 0) || cuts.some((c, i) =>
        !(c.bottom >= 0 && c.top > c.bottom && c.top <= height && c.right > c.left) ||
        (i > 0 && c.left < cuts[i - 1].right - 1e-6))) {
        unresolved.push({ key, wallId: wall.id });
        continue;
      }
      const p = (along, depth, h) => transform({
        x: wall.start.x + dx * along - dy * depth,
        y: wall.start.y + dy * along + dx * depth,
      }, h);
      function block(from, to, bottom, top) {
        if (to - from < 1e-7 || top <= bottom) return;
        const d = wall.thicknessM / 2;
        const corners = [-d, d].flatMap(side => [p(from, side, bottom), p(to, side, bottom), p(to, side, top), p(from, side, top)]);
        for (const indexes of [[0, 1, 2, 3], [4, 5, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5], [2, 3, 7, 6], [0, 1, 5, 4]]) {
          face(indexes.map(i => corners[i]), "wall", wall.id);
        }
      }
      let cursor = 0;
      for (const { left, right, bottom, top } of cuts) {
        block(cursor, left, 0, height);
        block(left, right, 0, bottom);
        block(left, right, top, height);
        cursor = right;
      }
      block(cursor, length, 0, height);
    }
  }
  return { faces, unresolved };
}
