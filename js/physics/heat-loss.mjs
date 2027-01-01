import { planRooms } from "../building/model.mjs";

const AIR_DENSITY_KG_M3 = 1.2;
const AIR_SPECIFIC_HEAT_J_KG_K = 1005;

function ventilationLoss(volume, airChanges) {
  return AIR_DENSITY_KG_M3 * AIR_SPECIFIC_HEAT_J_KG_K * (volume * airChanges / 3600);
}

export function roomEnvelopeLoss(project, zoneNumber, airChanges) {
  if (!Number.isFinite(airChanges) || airChanges < 0) throw new Error("networkNeedsAirChanges");
  const { siteMeasureGeometry, layout, boundaries } = project.building;
  const rooms = siteMeasureGeometry ? planRooms(siteMeasureGeometry).filter(({ key }) => layout?.rooms[key]?.zone === zoneNumber) : [];
  if (!rooms.length) throw new Error("networkNeedsRooms");
  let volume = 0, transmission = 0;
  const roomKeys = new Set(rooms.map(({ key }) => key));
  for (const { key, room } of rooms) {
    const height = layout.rooms[key].height ?? room.heightM;
    const points = room.outline;
    if (points.length < 3 || !Number.isFinite(height) || height <= 0) throw new Error("networkNeedsRoomVolume");
    const origin = points[0];
    const twiceArea = points.reduce((sum, p, i) => {
      const q = points[(i + 1) % points.length];
      return sum + (p.x - origin.x) * (q.y - origin.y) - (p.y - origin.y) * (q.x - origin.x);
    }, 0);
    if (!Number.isFinite(twiceArea) || twiceArea === 0) throw new Error("networkNeedsRoomVolume");
    volume += Math.abs(twiceArea) * height / 2;
  }
  let surfaceCount = 0;
  for (const surface of boundaries) {
    if (surface.geometrySource === undefined) continue;
    let source;
    try {
      source = JSON.parse(surface.geometrySource);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new Error("invalidBoundary", { cause: error });
    }
    if (!Array.isArray(source) || typeof source[0] !== "string" || !Array.isArray(source[1])) throw new Error("invalidBoundary");
    if (!roomKeys.has(source[0])) continue;
    if (![surface.areaM2, surface.uValueWm2K].every(v => Number.isFinite(v) && v >= 0)) throw new Error("incompleteBoundary");
    transmission += surface.areaM2 * surface.uValueWm2K;
    surfaceCount++;
  }
  if (!surfaceCount) throw new Error("networkNeedsZoneSurfaces");
  const loss = transmission + ventilationLoss(volume, airChanges);
  if (!Number.isFinite(loss)) throw new Error("invalidInputs");
  return loss;
}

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

  const ventilationWPerK = ventilationLoss(zone.volumeM3, zone.airChangesPerHour);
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
