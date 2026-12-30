import test from "node:test";
import assert from "node:assert/strict";
import { dewPoint, planarU, simulate } from "../js/physics/network.mjs";
import { compareTemperatures, fitPassiveTimeConstant, parseObservations } from "../js/physics/observations.mjs";
import { buildScene } from "../js/building/model.mjs";
import { solarGain } from "../js/physics/solar.mjs";

const zone = { capacity: 1000, loss: 100, initial: 20, target: 20, coolTarget: 25, heat: 0, cool: 0, gains: 0, cop: 2 };
const base = { zones: [zone], links: [], outdoor: 0, hours: 10, stepMinutes: 1, offHours: 0 };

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
