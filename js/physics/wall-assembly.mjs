import { planarU } from "./network.mjs";

export const WALL_MATERIALS = {
  brick: 0.77,
  silicate: 0.8,
  aeratedConcrete: 0.16,
  concrete: 1.7,
  wood: 0.13,
  lightweight: 0.15,
  custom: null,
};

export const INSULATION_MATERIALS = {
  none: null,
  eps: 0.039,
  xps: 0.035,
  mineralWool: 0.039,
  cellulose: 0.04,
  pur: 0.027,
  custom: null,
};

export function newWallAssembly() {
  return {
    wallMaterial: "brick", wallThicknessCm: null, wallConductivity: WALL_MATERIALS.brick,
    insulationMaterial: "none", insulationThicknessCm: null, insulationConductivity: null,
  };
}

export function validWallAssembly(assembly) {
  if (!assembly || typeof assembly !== "object" || Array.isArray(assembly) ||
      !Object.hasOwn(WALL_MATERIALS, assembly.wallMaterial) ||
      !Object.hasOwn(INSULATION_MATERIALS, assembly.insulationMaterial)) return false;
  return ["wallThicknessCm", "wallConductivity", "insulationThicknessCm", "insulationConductivity"]
    .every(key => assembly[key] === null || (Number.isFinite(assembly[key]) && assembly[key] > 0));
}

export function wallAssemblyU(assembly) {
  if (!validWallAssembly(assembly) || assembly.wallThicknessCm === null || assembly.wallConductivity === null ||
      (assembly.insulationMaterial !== "none" &&
        (assembly.insulationThicknessCm === null || assembly.insulationConductivity === null))) return null;
  const layers = [{ depth: assembly.wallThicknessCm / 100, conductivity: assembly.wallConductivity }];
  if (assembly.insulationMaterial !== "none") {
    layers.push({ depth: assembly.insulationThicknessCm / 100, conductivity: assembly.insulationConductivity });
  }
  if (layers.some(layer => layer.depth <= 0 || !Number.isFinite(layer.depth / layer.conductivity)) ||
      !Number.isFinite(layers.reduce((sum, layer) => sum + layer.depth / layer.conductivity, 0.17))) return null;
  const value = planarU(layers, 0.13, 0.04);
  return Number.isFinite(value) && value > 0 ? value : null;
}
