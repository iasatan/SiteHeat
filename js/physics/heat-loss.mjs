const AIR_DENSITY_KG_M3 = 1.2;
const AIR_SPECIFIC_HEAT_J_KG_K = 1005;

export function calculateHeatLoss(project) {
  const zone = project?.building?.zones?.[0];
  const outdoorTemperatureC = project?.conditions?.outdoorTemperatureC;
  if (!zone) return { valid: false, reason: "missingInputs" };
  if (project.building.zones.length !== 1) return { valid: false, reason: "unsupportedZones" };
  if (!Number.isFinite(outdoorTemperatureC)) return { valid: false, reason: "missingInputs" };

  const required = [
    ["volumeM3", "Zone air volume"],
    ["airChangesPerHour", "Air-change rate"],
    ["setpointC", "Indoor setpoint"],
  ];
  for (const [key] of required) {
    if (!Number.isFinite(zone[key]) || zone[key] < 0) return { valid: false, reason: "missingInputs" };
  }
  if (project.building.boundaries.length === 0) return { valid: false, reason: "missingBoundaries" };

  let transmissionWPerK = 0;
  for (const boundary of project.building.boundaries) {
    if (boundary.zoneId !== zone.id) return { valid: false, reason: "invalidBoundary" };
    if (boundary.areaM2 === null || boundary.uValueWm2K === null) {
      return { valid: false, reason: "incompleteBoundary" };
    }
    if (!Number.isFinite(boundary.areaM2) || boundary.areaM2 < 0 ||
        !Number.isFinite(boundary.uValueWm2K) || boundary.uValueWm2K < 0) {
      return { valid: false, reason: "invalidBoundary" };
    }
    const boundaryCoefficient = boundary.areaM2 * boundary.uValueWm2K;
    if (!Number.isFinite(boundaryCoefficient) || !Number.isFinite(transmissionWPerK + boundaryCoefficient)) {
      return { valid: false, reason: "invalidInputs" };
    }
    transmissionWPerK += boundaryCoefficient;
  }

  const volumeFlowM3PerSecond = zone.volumeM3 * zone.airChangesPerHour / 3600;
  const ventilationWPerK = AIR_DENSITY_KG_M3 * AIR_SPECIFIC_HEAT_J_KG_K * volumeFlowM3PerSecond;
  const heatLossCoefficientWPerK = transmissionWPerK + ventilationWPerK;
  const designHeatLoadW = heatLossCoefficientWPerK * Math.max(0, zone.setpointC - outdoorTemperatureC);
  if (![ventilationWPerK, heatLossCoefficientWPerK, designHeatLoadW].every(Number.isFinite)) {
    return { valid: false, reason: "invalidInputs" };
  }

  return {
    valid: true,
    transmissionWPerK,
    ventilationWPerK,
    heatLossCoefficientWPerK,
    designHeatLoadW,
  };
}
