import test from "node:test";
import assert from "node:assert/strict";
import { calculateHeatLoss, roomEnvelopeLoss, zoneRoomVolume } from "../js/physics/heat-loss.mjs";

test("copies only the assigned rooms' exterior rows and requires explicit ventilation and U-values", () => {
  const outline = [[0, 0], [4, 0], [4, 3], [0, 3]].map(([x, y]) => ({ x, y }));
  const key = id => JSON.stringify(["b", "f", id]);
  const boundary = (id, areaM2, uValueWm2K) => ({ geometrySource: JSON.stringify([key(id), ["w"]]), areaM2, uValueWm2K });
  const building = {
    siteMeasureGeometry: { buildings: [{ id: "b", floors: [{ id: "f", rooms: [
      { id: "a", outline, heightM: 3 }, { id: "b", outline, heightM: 3 }, { id: "c", outline, heightM: 3 },
    ] }] }] },
    layout: { rooms: { [key("a")]: { zone: 2 }, [key("b")]: { zone: 2, height: 2 }, [key("c")]: { zone: 1 } } },
    boundaries: [boundary("a", 10, 0.5), boundary("a", 2, 2), boundary("c", 50, null), { areaM2: 100, uValueWm2K: 9 }],
  };
  const project = { building };
  assert.equal(roomEnvelopeLoss(project, 2, 0), 9);
  assert.ok(Math.abs(roomEnvelopeLoss(project, 2, 0.5) - 19.05) < 1e-9);
  assert.throws(() => roomEnvelopeLoss(project, 2, null), /networkNeedsAirChanges/);
  assert.throws(() => roomEnvelopeLoss(project, 1, 0), /incompleteBoundary/);
});
import { createProject, validateProject } from "../js/core/project.mjs";

function configuredProject() {
  const project = createProject("test-project", "2026-01-01T00:00:00.000Z");
  const zone = project.building.zones[0];
  zone.volumeM3 = 100;
  zone.airChangesPerHour = 0.5;
  zone.setpointC = 20;
  project.conditions.outdoorTemperatureC = 0;
  project.building.boundaries.push({
    id: "wall-1",
    name: "Wall",
    zoneId: zone.id,
    areaM2: 10,
    uValueWm2K: 0.5,
  });
  return project;
}

test("calculates transmission, ventilation, and design load in SI units", () => {
  const result = calculateHeatLoss(configuredProject());
  assert.equal(result.valid, true);
  assert.equal(result.transmissionWPerK, 5);
  assert.equal(result.ventilationWPerK, 16.75);
  assert.equal(result.designHeatLoadW, 435);
});

test("uses room geometry for the single-zone air volume", () => {
  const project = configuredProject();
  const key = id => JSON.stringify(["b", "f", id]);
  const outline = (width, depth) => [[0, 0], [width, 0], [width, depth], [0, depth]].map(([x, y]) => ({ x, y }));
  project.building.siteMeasureGeometry = { buildings: [{ id: "b", floors: [{ id: "f", rooms: [
    { id: "main", outline: outline(4, 3), heightM: 3 },
    { id: "unassigned", outline: outline(2, 2), heightM: 4 },
    { id: "other", outline: outline(10, 10), heightM: 3 },
  ] }] }] };
  project.building.layout = { floors: {}, rooms: {
    [key("main")]: { zone: 1, height: 2 },
    [key("unassigned")]: {},
    [key("other")]: { zone: 2 },
  } };

  assert.equal(zoneRoomVolume(project), 40);
  assert.equal(zoneRoomVolume(project, 2), 300);
  assert.equal(calculateHeatLoss(project).ventilationWPerK, 6.7);
});

test("does not produce heat load for an outdoor temperature above setpoint", () => {
  const project = configuredProject();
  project.conditions.outdoorTemperatureC = 25;
  assert.equal(calculateHeatLoss(project).designHeatLoadW, 0);
});

test("rejects incomplete zone inputs and negative envelope values", () => {
  const project = configuredProject();
  project.building.zones[0].volumeM3 = null;
  assert.equal(calculateHeatLoss(project).valid, false);
  project.building.zones[0].volumeM3 = 100;
  project.building.boundaries[0].areaM2 = -1;
  assert.equal(calculateHeatLoss(project).valid, false);
});

test("refuses to calculate while an added envelope boundary is incomplete", () => {
  const project = configuredProject();
  project.building.boundaries[0].areaM2 = null;
  assert.deepEqual(calculateHeatLoss(project), { valid: false, reason: "incompleteBoundary" });
  assert.deepEqual(validateProject(project), []);
});

test("does not report a design load when the envelope has not been entered", () => {
  const project = configuredProject();
  project.building.boundaries = [];
  assert.deepEqual(calculateHeatLoss(project), { valid: false, reason: "missingBoundaries" });
});

test("validates imported project references and identifiers", () => {
  const project = configuredProject();
  assert.deepEqual(validateProject(project), []);
  project.building.boundaries[0].zoneId = "missing-zone";
  assert.ok(validateProject(project).some(issue => issue.includes("unknown zone")));
});

test("rejects imported multi-zone projects until the calculator supports them", () => {
  const project = configuredProject();
  project.building.zones.push({ ...project.building.zones[0], id: "zone-2" });
  assert.ok(validateProject(project).some(issue => issue.includes("exactly one")));
  assert.deepEqual(calculateHeatLoss(project), { valid: false, reason: "unsupportedZones" });
});
