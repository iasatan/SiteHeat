import { INSULATION_MATERIALS, WALL_MATERIALS, newWallAssembly, wallAssemblyU } from "./wall-assembly.mjs";

export function mountWallAssembly(cell, boundary, t, changed) {
  const details = document.createElement("details");
  details.className = "wall-assembly";
  const summary = document.createElement("summary");
  summary.textContent = t("wallAssembly");
  details.append(summary);
  const content = document.createElement("div");
  details.append(content);
  cell.append(details);

  function render() {
    content.replaceChildren();
    const assembly = boundary.wallAssembly;
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "button button-secondary";
    toggle.textContent = t(assembly ? "wallManual" : "wallAutomatic");
    toggle.addEventListener("click", () => {
      if (boundary.wallAssembly) delete boundary.wallAssembly;
      else {
        boundary.wallAssembly = newWallAssembly();
        boundary.uValueWm2K = null;
      }
      render();
      changed();
    });
    content.append(toggle);
    if (!assembly) return;

    const note = document.createElement("p");
    note.className = "section-note";
    note.textContent = t("wallAssemblyNote");
    content.append(note);
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.className = "section-note";
    content.append(status);
    const update = () => {
      boundary.uValueWm2K = wallAssemblyU(assembly);
      status.textContent = boundary.uValueWm2K === null ? t("wallAssemblyIncomplete") : "";
      changed();
    };
    status.textContent = boundary.uValueWm2K === null ? t("wallAssemblyIncomplete") : "";
    const select = (label, key, materials, conductivityKey) => {
      const wrapper = document.createElement("label");
      wrapper.className = "field";
      wrapper.append(t(label));
      const input = document.createElement("select");
      for (const material of Object.keys(materials)) input.add(new Option(t(`material_${material}`), material));
      input.value = assembly[key];
      input.addEventListener("change", () => {
        assembly[key] = input.value;
        assembly[conductivityKey] = materials[input.value];
        update();
        render();
      });
      wrapper.append(input);
      content.append(wrapper);
    };
    const number = (label, key) => {
      const wrapper = document.createElement("label");
      wrapper.className = "field";
      wrapper.append(t(label));
      const input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.step = "any";
      input.inputMode = "decimal";
      input.value = assembly[key] ?? "";
      input.addEventListener("input", () => {
        const value = input.valueAsNumber;
        assembly[key] = Number.isFinite(value) && value > 0 ? value : null;
        input.setAttribute("aria-invalid", assembly[key] === null ? "true" : "false");
        update();
      });
      wrapper.append(input);
      content.append(wrapper);
    };
    select("wallMaterial", "wallMaterial", WALL_MATERIALS, "wallConductivity");
    number("wallThicknessCm", "wallThicknessCm");
    number("wallConductivity", "wallConductivity");
    select("insulationMaterial", "insulationMaterial", INSULATION_MATERIALS, "insulationConductivity");
    if (assembly.insulationMaterial !== "none") {
      number("insulationThicknessCm", "insulationThicknessCm");
      number("insulationConductivity", "insulationConductivity");
    }
  }
  render();
}
