import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSiteMeasure } from "../js/import/sitemeasure-adapter.mjs";
import { buildScene } from "../js/building/model.mjs";
import { exteriorAreas, syncExteriorAreas } from "../js/building/envelope.mjs";
import { planRooms } from "../js/building/model.mjs";

function fixture() {
  const p = (xMeters, yMeters) => ({ xMeters, yMeters });
  const points = [p(0, 0), p(5, 0), p(5, 3), p(0, 3)];
  const wall = (id, start, end) => ({ id, start, end, thicknessMeters: 0.2 });
  const room = {
    id: "room", name: "Room", points,
    walls: [
      wall("left", points[0], p(1, 0)), wall("middle", p(2, 0), p(3, 0)),
      wall("right", p(4, 0), points[1]), wall("east", points[1], points[2]),
      wall("south", points[2], points[3]), wall("west", points[3], points[0]),
    ],
    doors: [{ id: "door", wallId: "left", rightWallId: "middle", offsetMeters: 1, widthMeters: 1 }],
    windows: [
      { id: "split-window", wallId: "middle", rightWallId: "right", offsetMeters: 3, widthMeters: 1 },
      { id: "window", wallId: "south", offsetMeters: 1, widthMeters: 2, heightMeters: 1.2 },
    ],
  };
  const file = {
    format: "sitemeasure-project", formatVersion: 1, applicationVersion: "1.0.0",
    exportedAt: "2026-01-01T00:00:00Z",
    project: { id: "project", name: "Test", schemaVersion: 1, preferredUnits: "imperial",
      buildings: [{ id: "building", name: "Building", floors: [{ id: "floor", name: "Ground", level: 0, rooms: [room] }] }],
    },
  };
  return { file, room };
}

test("normalizes local meters and uses SiteMeasure display heights when opening heights are omitted", () => {
  const { file } = fixture();
  const result = normalizeSiteMeasure(file);
  const room = result.buildings[0].floors[0].rooms[0];
  assert.equal(result.sourceProjectId, "project");
  assert.equal(room.id, "room");
  assert.equal(room.heightM, null);
  assert.deepEqual(room.openings.map(({ id, start, end, heightM, sillM }) => ({ id, start, end, heightM, sillM })), [
    { id: "door", start: { x: 1, y: 0 }, end: { x: 2, y: 0 }, heightM: 2.1, sillM: 0 },
    { id: "split-window", start: { x: 3, y: 0 }, end: { x: 4, y: 0 }, heightM: 1.2, sillM: null },
    { id: "window", start: { x: 4, y: 3 }, end: { x: 2, y: 3 }, heightM: 1.2, sillM: null },
  ]);
  assert.deepEqual(room.issues.map(note => note.code), ["roomHeight", "windowSill", "windowSill"]);
});

test("reports explicitly invalid opening heights instead of applying display defaults", () => {
  const { file, room } = fixture();
  room.heightMeters = 2;
  room.doors[0].heightMeters = 2.4;
  room.windows[0].heightMeters = -1;
  const normalized = normalizeSiteMeasure(file).buildings[0].floors[0].rooms[0];
  assert.deepEqual(normalized.issues.filter(note => note.code === "openingHeight").map(note => note.entityId), [
    "door", "split-window",
  ]);
  assert.equal(normalized.openings[0].heightM, 2.4);
  assert.equal(normalized.openings[1].heightM, null);
});

test("uses omitted display-default heights when estimating exterior opening areas", () => {
  const { file, room: sourceRoom } = fixture();
  sourceRoom.heightMeters = 3;
  delete sourceRoom.windows[1].heightMeters;
  sourceRoom.windows[1].sillHeightMeters = 0.8;
  const room = normalizeSiteMeasure(file).buildings[0].floors[0].rooms[0];
  assert.equal(exteriorAreas(room, "south", { height: 3 }).opaque, 12.6);
});

test("reports bad split gaps, conflicting measurements and overlapping or disconnected walls", () => {
  const { file, room } = fixture();
  room.walls[0].lengthMeters = 1.5;
  room.walls.push({ ...room.walls[3], id: "duplicate" });
  room.doors[0].widthMeters = 0.5;
  const result = normalizeSiteMeasure(file).buildings[0].floors[0].rooms[0];
  assert.equal(result.walls[0].lengthM, 1);
  assert.equal(result.walls[0].measuredLengthM, 1.5);
  assert.ok(!result.openings.some(opening => opening.id === "door"));
  for (const code of ["openingGap", "wallLength", "wallOverlap", "wallConnections"]) {
    assert.ok(result.issues.some(note => note.code === code), code);
  }
});

test("uses the exported window sill height in the 3D scene unless overridden", () => {
  const { file, room: sourceRoom } = fixture();
  sourceRoom.heightMeters = 3;
  sourceRoom.doors[0].heightMeters = 2.1;
  sourceRoom.windows[0].heightMeters = 1.2;
  sourceRoom.windows[0].sillHeightMeters = 0.5;
  sourceRoom.windows[1].sillHeightMeters = 0.8;
  const room = normalizeSiteMeasure(file).buildings[0].floors[0].rooms[0];
  assert.deepEqual(room.openings.filter(opening => opening.kind === "window").map(opening => opening.sillM), [0.5, 0.8]);

  const ref = { room, key: "room", floorKey: "floor" };
  const layout = { floors: { floor: 0 }, rooms: { room: { x: 0, y: 0, angle: 0 } } };
  const wallFaces = buildScene([ref], layout).faces.filter(face => face.kind === "wall" && face.wallId === "south");
  assert.ok(wallFaces.some(face => face.points.every(([, , z]) => z === 0.8)));

  layout.rooms.room.openings = { window: { sill: 1 } };
  const overriddenFaces = buildScene([ref], layout).faces.filter(face => face.kind === "wall" && face.wallId === "south");
  assert.ok(overriddenFaces.some(face => face.points.every(([, , z]) => z === 1)));
});

test("rejects backup containers and unknown versions", () => {
  const { file } = fixture();
  assert.throws(() => normalizeSiteMeasure({ ...file, format: "sitemeasure-backup" }), /smVersion/);
  assert.throws(() => normalizeSiteMeasure({ ...file, formatVersion: 2 }), /smVersion/);
});

test("copies one opaque area for a split wall and counts each opening only once", () => {
  const { file } = fixture();
  const room = normalizeSiteMeasure(file).buildings[0].floors[0].rooms[0];
  assert.throws(() => exteriorAreas(room, "middle", { height: 3 }), /areaUnresolved/);
  const placement = { height: 3, openings: { door: { height: 2 }, "split-window": { height: 1, sill: 1 } } };
  const result = exteriorAreas(room, "middle", placement);
  assert.deepEqual(result, {
    wallIds: ["left", "middle", "right"], opaque: 12,
    openings: [{ id: "door", kind: "door", areaM2: 2 }, { id: "split-window", kind: "window", areaM2: 1 }],
  });
  assert.deepEqual(exteriorAreas(room, "right", placement), result);
  assert.equal(exteriorAreas(room, "south", { height: 3, openings: { window: { sill: 0.8 } } }).opaque, 12.6);
});

test("updates linked wall and opening areas, clears unresolved areas and preserves snapshots", () => {
  const { file, room: sourceRoom } = fixture();
  sourceRoom.heightMeters = 3;
  sourceRoom.windows[1].sillHeightMeters = 0.8;
  const geometry = normalizeSiteMeasure(file);
  const { key } = planRooms(geometry)[0];
  const source = JSON.stringify([key, ["south"]]);
  const wall = { geometrySource: source, geometrySurface: { kind: "opaque" }, areaM2: 0, uValueWm2K: 0.4 };
  const window = { geometrySource: source, geometrySurface: { kind: "opening", id: "window" }, areaM2: 0, uValueWm2K: 1.2 };
  const snapshot = { geometrySource: source, areaM2: 7 };
  const placement = { height: 3, openings: {} };
  const project = { building: { siteMeasureGeometry: geometry, layout: { rooms: { [key]: placement } }, boundaries: [wall, window, snapshot] } };
  assert.equal(syncExteriorAreas(project), true);
  assert.equal(wall.areaM2, 12.6);
  assert.equal(window.areaM2, 2.4);
  assert.equal(snapshot.areaM2, 7);
  assert.equal(syncExteriorAreas(project), false);
  placement.height = 4;
  placement.openings.window = { height: 2, sill: 1 };
  assert.equal(syncExteriorAreas(project), true);
  assert.equal(wall.areaM2, 16);
  assert.equal(window.areaM2, 4);
  assert.equal(wall.uValueWm2K, 0.4);
  placement.height = 1;
  syncExteriorAreas(project);
  assert.equal(wall.areaM2, null);
  assert.equal(window.areaM2, null);
  placement.height = 4;
  syncExteriorAreas(project);
  assert.equal(wall.areaM2, 16);
  assert.equal(window.areaM2, 4);
});

test("previews an exported split gap even when its neighbor is not aligned", () => {
  const { file, room } = fixture();
  room.walls[2].end = { xMeters: 5, yMeters: 0.2 };
  const result = normalizeSiteMeasure(file).buildings[0].floors[0].rooms[0];
  assert.ok(result.openings.some(opening => opening.id === "split-window"));
  assert.ok(result.issues.some(note => note.code === "openingAlignment" && note.entityId === "split-window"));
});
