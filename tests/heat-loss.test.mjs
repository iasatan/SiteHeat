import test from "node:test";
import assert from "node:assert/strict";
import { calculateHeatLoss } from "../js/physics/heat-loss.mjs";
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
