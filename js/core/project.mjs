import { validWallAssembly, wallAssemblyU } from "../physics/wall-assembly.mjs";

export const PROJECT_SCHEMA_VERSION = 1;

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

export function createProject(id, now = new Date().toISOString()) {
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id,
    name: "SiteHeat project",
    createdAt: now,
    updatedAt: now,
    building: {
      zones: [{
        id: `${id}-zone-1`,
        name: "Main zone",
        volumeM3: null,
        airChangesPerHour: null,
        setpointC: null,
      }],
      boundaries: [],
    },
    conditions: { outdoorTemperatureC: null },
  };
}

export function validateProject(project) {
  const issues = [];
  if (!project || typeof project !== "object" || Array.isArray(project)) {
    return ["Project file must contain a JSON object."];
  }
  if (project.schemaVersion !== PROJECT_SCHEMA_VERSION) {
    issues.push(`Unsupported project schema version: ${String(project.schemaVersion)}.`);
  }
  if (typeof project.id !== "string" || !project.id.trim()) issues.push("Project id is missing.");
  if (typeof project.name !== "string") issues.push("Project name must be text.");
  if (!project.building || !Array.isArray(project.building.zones) || !Array.isArray(project.building.boundaries)) {
    issues.push("Building must contain zones and boundaries arrays.");
    return issues;
  }
  const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const layout = project.building.layout;
  if (layout !== undefined && (!record(layout) || !record(layout.floors) || !record(layout.rooms) ||
      (layout.autoFloors !== undefined && (!record(layout.autoFloors) ||
        Object.values(layout.autoFloors).some(value => typeof value !== "boolean"))) ||
      Object.values(layout.rooms).some(room => !record(room) || !record(room.openings)))) {
    issues.push("Building layout has invalid room or floor settings.");
  }
  const analysis = project.analysis;
  const validMeasurements = rows => Array.isArray(rows) && rows.every((row, i) =>
    record(row) && isFiniteNumber(row.time) && isFiniteNumber(new Date(row.time).getTime()) &&
    (i === 0 || row.time > rows[i - 1].time) &&
    (row.temperatureC === null || isFiniteNumber(row.temperatureC)) &&
    (row.humidity === null || (isFiniteNumber(row.humidity) && row.humidity >= 0 && row.humidity <= 100)));
  if (analysis !== undefined && (!record(analysis) ||
      (analysis.measurements !== undefined && !validMeasurements(analysis.measurements)) ||
      (analysis.sensors !== undefined && (!Array.isArray(analysis.sensors) || analysis.sensors.some(sensor =>
        !record(sensor) || typeof sensor.name !== "string" || typeof sensor.start !== "string" ||
        typeof sensor.passiveEnd !== "string" || !validMeasurements(sensor.measurements) ||
        (sensor.placement !== undefined && (!record(sensor.placement) || typeof sensor.placement.roomKey !== "string" ||
          !["x", "y", "z"].every(axis => sensor.placement[axis] === null || isFiniteNumber(sensor.placement[axis])))) ||
        (sensor.zone !== null && (!Number.isSafeInteger(sensor.zone) || sensor.zone < 1))))) ||
      (analysis.scenarios !== undefined && (!Array.isArray(analysis.scenarios) ||
        analysis.scenarios.some(s => !record(s) || typeof s.name !== "string" || typeof s.input !== "string" ||
          ![s.heatWh, s.coolWh, s.deliveredWh].every(isFiniteNumber)))))) {
    issues.push("Engineering data has invalid measurements or scenarios.");
  }
  if (!project.conditions ||
      (project.conditions.outdoorTemperatureC !== null && !isFiniteNumber(project.conditions.outdoorTemperatureC))) {
    issues.push("Outdoor temperature must be a finite number or null.");
  }
  if (project.building.zones.length !== 1) issues.push("Schema version 1 supports exactly one thermal zone.");
  const zoneIds = new Set();
  for (const zone of project.building.zones) {
    if (!zone || typeof zone.id !== "string" || !zone.id.trim() || zoneIds.has(zone.id)) {
      issues.push("Every zone must have a unique, non-empty id.");
      continue;
    }
    zoneIds.add(zone.id);
    if (typeof zone.name !== "string") issues.push(`Zone ${zone.id} must have a name.`);
    for (const key of ["volumeM3", "airChangesPerHour", "setpointC"]) {
      if (zone[key] !== null && !isFiniteNumber(zone[key])) issues.push(`Zone ${zone.id}: ${key} must be a finite number or null.`);
    }
  }
  const boundaryIds = new Set();
  for (const boundary of project.building.boundaries) {
    if (!boundary || typeof boundary.id !== "string" || !boundary.id.trim() || boundaryIds.has(boundary.id)) {
      issues.push("Every boundary must have a unique, non-empty id.");
      continue;
    }
    boundaryIds.add(boundary.id);
    if (typeof boundary.name !== "string") issues.push(`Boundary ${boundary.id} must have a name.`);
    if (!zoneIds.has(boundary.zoneId)) issues.push(`Boundary ${boundary.id} refers to an unknown zone.`);
    for (const key of ["areaM2", "uValueWm2K"]) {
      if (boundary[key] !== null && (!isFiniteNumber(boundary[key]) || boundary[key] < 0)) {
        issues.push(`Boundary ${boundary.id}: ${key} must be a non-negative finite number or null.`);
      }
      if (boundary.wallAssembly !== undefined &&
          (!validWallAssembly(boundary.wallAssembly) || boundary.uValueWm2K !== wallAssemblyU(boundary.wallAssembly))) {
        issues.push(`Boundary ${boundary.id}: wall assembly or calculated U-value is invalid.`);
      }
    }
  }
  return issues;
}

export function cloneProject(project) {
  return structuredClone(project);
}
