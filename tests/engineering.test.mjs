import test from "node:test";
import assert from "node:assert/strict";
import { dewPoint, planarU, simulate } from "../js/physics/network.mjs";
import { compareTemperatures, fitPassiveTimeConstant, mergeObservations, migrateSensorSeries, parseObservations } from "../js/physics/observations.mjs";
import { createProject, validateProject } from "../js/core/project.mjs";
import { buildScene, initializeLayout, planRooms, sensorPosition, updateFloorElevations } from "../js/building/model.mjs";
import { solarGain } from "../js/physics/solar.mjs";
import { removeNetworkZone } from "../js/physics/network-editor.mjs";

const zone = { capacity: 1000, loss: 100, initial: 20, target: 20, coolTarget: 25, heat: 0, cool: 0, gains: 0, cop: 2 };
const base = { zones: [zone], links: [], outdoor: 0, hours: 10, stepMinutes: 1, offHours: 0 };

test("initializes a level-based room layout while preserving manually placed coordinates", () => {
  const geometry = { buildings: [{ id: "b", floors: [
    { id: "ground", name: "Ground", level: 0, rooms: [
      { id: "a", heightM: 2.1, outline: [{ x: 5, y: 2 }, { x: 7, y: 2 }, { x: 7, y: 4 }] },
      { id: "c", heightM: 3.8, outline: [{ x: -1, y: 3 }, { x: 2, y: 3 }, { x: 2, y: 6 }] },
    ] },
    { id: "upper", name: "Upper", level: 2, rooms: [
      { id: "d", outline: [{ x: 1, y: -2 }, { x: 3, y: -2 }, { x: 3, y: 0 }] },
    ] },
  ] }] };
  const refs = planRooms(geometry);
  const layout = { floors: {}, rooms: {
    [refs[1].key]: { x: 20, y: 5, angle: 45, openings: {} },
  } };

  assert.equal(initializeLayout(refs, layout), true);
  assert.equal(layout.floors[refs[0].floorKey], 0);
  assert.ok(Math.abs(layout.floors[refs[2].floorKey] - 4.1) < 1e-10);
  assert.deepEqual(layout.rooms[refs[0].key], { x: 0, y: 0, angle: 0, openings: {} });
  assert.deepEqual(layout.rooms[refs[1].key], { x: 20, y: 5, angle: 45, openings: {} });
  assert.deepEqual(layout.rooms[refs[2].key], { x: 0, y: 0, angle: 0, openings: {} });
  assert.equal(initializeLayout(refs, layout), false);
});

test("keeps imported room and floor coordinates together and restores old placements on request", () => {
  const room = (id, x, y, width, depth) => ({
    id, heightM: 2.1, walls: [], openings: [],
    outline: [{ x, y }, { x: x + width, y }, { x: x + width, y: y + depth }, { x, y: y + depth }],
  });
  const refs = planRooms({ buildings: [
    { id: "first", floors: [
      { id: "ground", level: 0, rooms: [
        room("living", 2.5, 1.5, 4, 3.1), room("kitchen", 3.822, 4.626, 2.4, 2),
        room("hall", 2.482, 4.6, 1.34, 3.6), room("bath", 3.822, 6.703, 2.4, 1.5),
      ] },
      { id: "upper", level: 1, rooms: [room("upper-room", 3.9, 2.572, 2.62, 3.128)] },
    ] },
    { id: "second", floors: [{ id: "ground", level: 0, rooms: [room("other", -2, 0, 1, 1)] }] },
  ] });
  const layout = { floors: {}, rooms: {} };
  initializeLayout(refs, layout);
  const scene = buildScene(refs, layout);
  for (const ref of refs.slice(0, 5)) {
    const face = scene.faces.find(face => face.key === ref.key && face.kind === "floor");
    assert.deepEqual(face.points.map(([x, y]) => ({ x, y })), ref.room.outline);
  }
  assert.equal(layout.rooms[refs[5].key].x, 11.52);
  layout.rooms[refs[0].key] = { x: 42, y: -3, angle: 90, height: 3, zone: 2, openings: { door: { height: 2 } } };
  initializeLayout(refs, layout);
  assert.equal(layout.rooms[refs[0].key].x, 42);
  assert.equal(initializeLayout(refs, layout, { resetPositions: true }), true);
  assert.deepEqual(layout.rooms[refs[0].key], {
    x: 0, y: 0, angle: 0, height: 3, zone: 2, openings: { door: { height: 2 } },
  });
  assert.equal(initializeLayout(refs, layout, { resetPositions: true }), false);
});

test("recalculates automatic elevations from room heights and preserves manual elevations", () => {
  const room = (id, heightM) => ({ id, heightM, outline: [] });
  const geometry = { buildings: [{ id: "b", floors: [
    { id: "top", level: 2, rooms: [room("top", 2.5)] },
    { id: "basement", level: -1, rooms: [room("basement", 2.1)] },
    { id: "ground", level: 0, rooms: [room("ground", 3.8)] },
    { id: "first", level: 1, rooms: [room("first", 2.1)] },
  ] }] };
  const refs = planRooms(geometry);
  const byFloor = id => refs.find(ref => ref.floor.id === id);
  const layout = { floors: {}, rooms: {} };
  initializeLayout(refs, layout);
  const z = id => layout.floors[byFloor(id).floorKey];
  assert.ok(Math.abs(z("basement") + 2.4) < 1e-10);
  assert.equal(z("ground"), 0);
  assert.ok(Math.abs(z("first") - 4.1) < 1e-10);
  assert.ok(Math.abs(z("top") - 6.5) < 1e-10);
  layout.rooms[byFloor("ground").key].height = 2.1;
  updateFloorElevations(refs, layout);
  assert.ok(Math.abs(z("first") - 2.4) < 1e-10);
  assert.ok(Math.abs(z("top") - 4.8) < 1e-10);
  layout.autoFloors[byFloor("first").floorKey] = false;
  layout.floors[byFloor("first").floorKey] = 5;
  updateFloorElevations(refs, layout);
  assert.equal(z("first"), 5);
  assert.ok(Math.abs(z("top") - 7.4) < 1e-10);
});

test("withholds dependent elevations when a room height is unknown and keeps existing elevations", () => {
  const geometry = { buildings: [{ id: "b", floors: [
    { id: "ground", level: 0, rooms: [{ id: "a", heightM: null, outline: [] }] },
    { id: "first", level: 1, rooms: [{ id: "b", heightM: 2.1, outline: [] }] },
    { id: "top", level: 2, rooms: [{ id: "c", heightM: 2.1, outline: [] }] },
  ] }] };
  const refs = planRooms(geometry);
  const layout = { floors: { [refs[1].floorKey]: 7 }, rooms: {} };
  initializeLayout(refs, layout);
  assert.equal(layout.floors[refs[1].floorKey], 7);
  assert.ok(Math.abs(layout.floors[refs[2].floorKey] - 9.4) < 1e-10);
  layout.autoFloors[refs[1].floorKey] = true;
  updateFloorElevations(refs, layout);
  assert.equal(layout.floors[refs[1].floorKey], null);
  assert.equal(layout.floors[refs[2].floorKey], null);
  layout.rooms[refs[0].key].height = 2.1;
  updateFloorElevations(refs, layout);
  assert.ok(Math.abs(layout.floors[refs[1].floorKey] - 2.4) < 1e-10);
});

test("uses recalculated elevations in the 3D scene and persists automatic settings", () => {
  const room = (id, heightM) => ({ id, heightM, walls: [], openings: [],
    outline: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 2 }],
  });
  const refs = planRooms({ buildings: [{ id: "b", floors: [
    { id: "ground", level: 0, rooms: [room("a", 2.1)] },
    { id: "upper", level: 1, rooms: [room("b", 3.8)] },
  ] }] });
  const layout = { floors: {}, rooms: {} };
  initializeLayout(refs, layout);
  const floor = buildScene(refs, layout).faces.find(face => face.key === refs[1].key && face.kind === "floor");
  assert.ok(floor.points.every(([, , z]) => Math.abs(z - 2.4) < 1e-10));
  const project = createProject("layout");
  project.building.layout = JSON.parse(JSON.stringify(layout));
  assert.deepEqual(validateProject(project), []);
  assert.equal(initializeLayout(refs, project.building.layout), false);
});

test("removes incident links and preserves the endpoints of remaining links when deleting a zone", () => {
  const settings = { ...base, zones: [{ name: "A" }, { name: "B" }, { name: "C" }], links: [
    { a: 0, b: 1, h: 13 }, { a: 2, b: 0, h: 19 }, { a: null, b: 2, h: null },
  ] };
  const result = removeNetworkZone(settings, 1);
  assert.deepEqual(result.zones.map(z => z.name), ["A", "C"]);
  assert.deepEqual(result.links, [{ a: 1, b: 0, h: 19 }, { a: null, b: 1, h: null }]);
  assert.equal(result.hours, settings.hours);
  assert.equal(settings.links.length, 3);
});

test("implicit cooling approaches the analytical RC response at a one-minute step", () => {
  const { series, heatWh } = simulate(base);
  assert.ok(Math.abs(series.at(-1).temperatures[0] - 20 / Math.E) < 0.007);
  assert.equal(heatWh, 0);
});

test("interzone exchange conserves stored energy at large time steps", () => {
  const { series } = simulate({ ...base, stepMinutes: 600,
    zones: [{ ...zone, loss: 0 }, { ...zone, loss: 0, initial: 10, capacity: 2000 }],
    links: [{ a: 0, b: 1, h: 900 }],
  });
  const [a, b] = series.at(-1).temperatures;
  assert.ok(Math.abs(1000 * a + 2000 * b - 40000) < 1e-8);
  assert.ok(a > b && a < 20 && b > 10);
});

test("splits at weather and heating transitions and distinguishes equipment input from demand", () => {
  const result = simulate({ ...base, hours: 3, stepMinutes: 180, offHours: 1,
    zones: [{ ...zone, heat: 3000 }], weather: [{ hour: 0, temperatureC: 0 }, { hour: 2, temperatureC: 30 }],
  });
  assert.deepEqual(result.series.map(p => p.hour), [0, 1, 2, 3]);
  assert.ok(result.series[1].temperatures[0] < 20 && result.series[3].temperatures[0] > result.series[2].temperatures[0]);
  assert.ok(result.heatWh > 0);
  assert.equal(result.deliveredWh, result.heatWh / 2);
});

test("uses planar surface resistances and estimates dew point for known indoor conditions", () => {
  assert.ok(Math.abs(planarU([{ depth: 0.1, conductivity: 0.04 }], 0.13, 0.04) - 1 / 2.67) < 1e-12);
  assert.ok(Math.abs(dewPoint(20, 50) - 9.26) < 0.01);
});

test("solar estimate favors a south-facing window at winter noon and vanishes at night", () => {
  const options = { time: Date.UTC(2026, 11, 21, 12), latitude: 47, longitude: 0, azimuth: 180,
    direct: 600, diffuse: 100, area: 2, shgc: 0.5, shading: 1 };
  const south = solarGain(options);
  assert.ok(south.elevation > 18 && south.elevation < 22);
  assert.ok(south.watts > 600);
  assert.equal(solarGain({ ...options, azimuth: 0 }).watts, 50);
  assert.equal(solarGain({ ...options, time: Date.UTC(2026, 11, 21, 0) }).watts, 0);
});

test("hourly glazing gains apply only to the configured zone and split at weather changes", () => {
  const glazing = { azimuth: 180, area: 2, shgc: 1, shading: 1 };
  const weather = [
    { hour: 0, temperatureC: 0, direct: 0, diffuse: 200 },
    { hour: 1, temperatureC: 0, direct: 0, diffuse: 0 },
  ];
  const config = { ...base, hours: 2, stepMinutes: 120, weather,
    weatherSource: { start: "2026-12-21T12:00:00Z", latitude: 47, longitude: 0 },
    zones: [{ ...zone, loss: 0, solarWindows: [glazing, { ...glazing, shading: 0.5 }] }, { ...zone, loss: 0 }],
  };
  const result = simulate(config);
  assert.deepEqual(result.series.map(p => p.hour), [0, 1, 2]);
  for (const point of result.series.slice(1)) {
    assert.ok(Math.abs(point.temperatures[0] - 20.3) < 1e-10);
    assert.equal(point.temperatures[1], 20);
  }
  assert.throws(() => simulate({ ...config, hours: 2.5 }), /solarNeedsWeather/);
  assert.throws(() => simulate({ ...config, weather: [{ ...weather[0], diffuse: null }, weather[1]] }), /solarNeedsWeather/);
  assert.throws(() => simulate({ ...config, zones: [{ ...zone, solarWindows: [{ ...glazing, area: null }] }] }), /invalidSolarWindows/);
});

test("aligns readings and identifies only the passive time constant", () => {
  const start = Date.parse("2026-01-01T00:00:00Z");
  const points = [1, 2, 3].map(hour => ({
    timestamp: new Date(start + hour * 3600000).toISOString(), temperatureC: 20 * Math.exp(-hour / 10),
  }));
  const observations = parseObservations(JSON.stringify(points));
  const fit = fitPassiveTimeConstant(observations, start, start + 4 * 3600000, 20, 0);
  assert.ok(Math.abs(fit.hours - 10) < 1e-9);
  assert.ok(compareTemperatures(simulate(base), observations, start).rmse < 0.005);
  assert.throws(() => parseObservations("timestamp,humidity\n2026-01-01T00:00:00Z,101"), /invalidMeasurements/);
});

test("legacy readings migrate with their calibration and round-trip as distinct sensor series", () => {
  const project = createProject("legacy");
  const start = "2026-01-01T00:00:00Z";
  const measurements = parseObservations(`timestamp,temperatureC\n${start},20`);
  project.analysis = { sensorName: "Kitchen", measurements, start, zone: "2", fit: { hours: 10 } };
  assert.deepEqual(validateProject(project), []);
  const sensors = migrateSensorSeries(project.analysis);
  assert.deepEqual(sensors[0], { name: "Kitchen", measurements, start, zone: 2, passiveEnd: "", fit: { hours: 10 } });
  assert.equal(project.analysis.measurements, undefined);
  const sameTime = parseObservations(`timestamp,temperatureC\n${start},18`);
  sensors.push({ name: "Bedroom", measurements: mergeObservations([], sameTime), start, zone: 1, passiveEnd: "" });
  const reloaded = JSON.parse(JSON.stringify(project));
  assert.deepEqual(validateProject(reloaded), []);
  assert.deepEqual(migrateSensorSeries(reloaded.analysis).map(sensor => sensor.measurements[0].temperatureC), [20, 18]);
  assert.throws(() => mergeObservations(sensors[0].measurements, sameTime), /measurementConflict/);
});

test("withholds unknown opening geometry and creates a real gap once dimensions are supplied", () => {
  const start = { x: 0, y: 0 }, end = { x: 4, y: 0 };
  const room = { outline: [start, end, { x: 0, y: 3 }], heightM: 3,
    walls: [{ id: "w", start, end, thicknessM: 0.3 }],
    openings: [{ id: "d", kind: "door", wallId: "w", rightWallId: null, start: { x: 1, y: 0 }, widthM: 1, heightM: null }],
  };
  const layout = { floors: { f: 0 }, rooms: { r: { x: 0, y: 0, angle: 0, openings: {} } } };
  const refs = [{ room, key: "r", floorKey: "f" }];
  assert.equal(buildScene(refs, layout).unresolved.length, 1);
  layout.rooms.r.openings.d = { height: 2 };
  const scene = buildScene(refs, layout);
  assert.equal(scene.unresolved.length, 0);
  const walls = scene.faces.filter(face => face.kind === "wall");
  assert.equal(walls.length, 18);
  assert.ok(walls.every(({ points }) => !(
    Math.min(...points.map(p => p[0])) < 1.5 && Math.max(...points.map(p => p[0])) > 1.5 &&
    Math.min(...points.map(p => p[2])) < 1
  )));
});

test("sensor markers follow room rotation and are withheld outside a concave room or above its ceiling", () => {
  const ref = { key: "r", floorKey: "f", room: { heightM: 3,
    outline: [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]].map(([x, y]) => ({ x, y })),
  } };
  const layout = { floors: { f: 2 }, rooms: { r: { x: 5, y: 10, angle: 90 } } };
  const position = sensorPosition(ref, layout, { x: 2, y: 0.5, z: 1.5 });
  assert.deepEqual(position, [4.5, 12, 3.5]);
  assert.equal(sensorPosition(ref, layout, { x: 2, y: 2, z: 1.5 }), null);
  assert.equal(sensorPosition(ref, layout, { x: 2, y: 0.5, z: 4 }), null);
  assert.equal(sensorPosition(ref, { ...layout, floors: {} }, { x: 2, y: 0.5, z: 1.5 }), null);
});
