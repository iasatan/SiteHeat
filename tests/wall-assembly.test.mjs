import test from "node:test";
import assert from "node:assert/strict";
import { createProject, validateProject } from "../js/core/project.mjs";
import { newWallAssembly, wallAssemblyU } from "../js/physics/wall-assembly.mjs";
import { calculateHeatLoss } from "../js/physics/heat-loss.mjs";

test("calculates vertical wall U-values with and without insulation", () => {
  const assembly = { ...newWallAssembly(), wallThicknessCm: 30, wallConductivity: 0.6 };
  assert.ok(Math.abs(wallAssemblyU(assembly) - 1 / (0.13 + 0.3 / 0.6 + 0.04)) < 1e-12);
  Object.assign(assembly, { insulationMaterial: "eps", insulationThicknessCm: 10, insulationConductivity: 0.04 });
  assert.ok(Math.abs(wallAssemblyU(assembly) - 1 / (0.13 + 0.3 / 0.6 + 0.1 / 0.04 + 0.04)) < 1e-12);
  assembly.insulationMaterial = "none";
  assert.ok(Math.abs(wallAssemblyU(assembly) - 1 / 0.67) < 1e-12);
});

test("withholds incomplete, invalid and unrepresentable assemblies", () => {
  const assembly = newWallAssembly();
  assert.equal(wallAssemblyU(assembly), null);
  assembly.wallThicknessCm = 30;
  assembly.insulationMaterial = "custom";
  assert.equal(wallAssemblyU(assembly), null);
  assembly.insulationThicknessCm = -1;
  assert.equal(wallAssemblyU(assembly), null);
  assembly.insulationThicknessCm = 10;
  assembly.insulationConductivity = Number.MIN_VALUE;
  assert.equal(wallAssemblyU(assembly), null);
  assembly.wallMaterial = "unknown";
  assert.equal(wallAssemblyU(assembly), null);
});

test("persists assembly data and uses its calculated U-value for heat loss", () => {
  const project = createProject("test");
  Object.assign(project.building.zones[0], { volumeM3: 100, airChangesPerHour: 0, setpointC: 20 });
  project.conditions.outdoorTemperatureC = 0;
  const assembly = { ...newWallAssembly(), wallThicknessCm: 30 };
  const boundary = { id: "wall", name: "Wall", zoneId: "test-zone-1", areaM2: 20,
    uValueWm2K: wallAssemblyU(assembly), wallAssembly: assembly };
  project.building.boundaries.push(boundary);
  const restored = JSON.parse(JSON.stringify(project));
  assert.deepEqual(validateProject(restored), []);
  assert.ok(Math.abs(calculateHeatLoss(restored).transmissionWPerK - 20 * wallAssemblyU(assembly)) < 1e-12);
  restored.building.boundaries[0].wallAssembly.wallThicknessCm = 40;
  assert.ok(validateProject(restored).some(issue => issue.includes("wall assembly")));
  boundary.wallAssembly.wallThicknessCm = null;
  boundary.uValueWm2K = null;
  assert.deepEqual(validateProject(project), []);
});
