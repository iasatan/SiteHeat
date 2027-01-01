import { createProject, PROJECT_SCHEMA_VERSION, validateProject } from "./core/project.mjs";
import { serializeProject, showApplicationVersion } from "./core/project-file.mjs";
import { MAX_SITE_MEASURE_BYTES, normalizeSiteMeasure } from "./import/sitemeasure-adapter.mjs";
import { renderPlanPreview } from "./import/plan-preview.mjs";
import { calculateHeatLoss, zoneRoomVolume } from "./physics/heat-loss.mjs";
import { mountBuilding } from "./building/workspace.mjs";
import { syncExteriorAreas } from "./building/envelope.mjs";
import { mountWorkbench } from "./physics/workbench.mjs";
import { mountWallAssembly } from "./physics/wall-assembly-editor.mjs";
import { getProject, listProjects, saveProject } from "./storage/project-store.mjs";

const elements = Object.fromEntries([
  "language-select", "save-status", "project-name", "zone-name", "zone-volume",
  "zone-ach", "setpoint", "outdoor-temperature", "boundary-rows",
  "empty-boundaries", "calculation-message", "transmission-result", "project-picker",
  "ventilation-result", "design-result", "toast", "project-file",
  "install-app", "plan-dialog", "plan-preview", "plan-source-name", "saved-plan", "saved-plan-preview",
].map(id => [id, document.getElementById(id)]));

const translations = {};
let project;
let saveTimer;
let deferredInstallPrompt;
let toastTimer;
let currentLanguage = "hu";
let unmountWorkbench;

function makeId(prefix) {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function t(key) {
  return translations[currentLanguage][key] ?? key;
}

function syncZoneVolume() {
  const zone = project.building.zones[0];
  const volume = zoneRoomVolume(project);
  if (volume !== null) {
    const changed = zone.volumeM3 !== volume;
    zone.volumeM3 = volume;
    elements["zone-volume"].value = volume;
    elements["zone-volume"].readOnly = true;
    document.getElementById("zone-volume-note").hidden = false;
    updateCalculations();
    return changed;
  }
  const cleared = elements["zone-volume"].readOnly && zone.volumeM3 !== null;
  if (cleared) zone.volumeM3 = null;
  elements["zone-volume"].readOnly = false;
  elements["zone-volume"].value = zone.volumeM3 ?? "";
  document.getElementById("zone-volume-note").hidden = true;
  updateCalculations();
  return cleared;
}

function createLocalizedProject() {
  const nextProject = createProject(makeId("project"));
  nextProject.name = t("newProjectName");
  nextProject.building.zones[0].name = t("newZoneName");
  return nextProject;
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { elements.toast.hidden = true; }, 5000);
}

function translatePage() {
  document.documentElement.lang = currentLanguage;
  document.querySelectorAll("[data-i18n]").forEach(node => {
    const key = node.dataset.i18n;
    node.textContent = t(key);
  });
  elements["language-select"].value = currentLanguage;
  if (project) render();
}

function readNumber(input) {
  if (input.value.trim() === "") return null;
  const value = Number(input.value);
  return Number.isFinite(value) ? value : null;
}

function renderBoundaries() {
  const body = elements["boundary-rows"];
  body.replaceChildren();
  const boundaries = project.building.boundaries;
  elements["empty-boundaries"].hidden = boundaries.length !== 0;

  for (const boundary of boundaries) {
    const row = document.createElement("tr");
    row.dataset.boundaryId = boundary.id;

    const nameCell = document.createElement("td");
    const nameInput = document.createElement("input");
    nameInput.className = "boundary-input boundary-name";
    nameInput.type = "text";
    nameInput.maxLength = 120;
    nameInput.value = boundary.name;
    nameInput.setAttribute("aria-label", t("boundaryName"));
    nameInput.dataset.field = "name";
    nameCell.append(nameInput);

    const areaCell = document.createElement("td");
    const areaInput = document.createElement("input");
    areaInput.className = "boundary-input boundary-number";
    areaInput.type = "number";
    areaInput.min = "0";
    areaInput.step = "any";
    areaInput.inputMode = "decimal";
    areaInput.value = boundary.areaM2 ?? "";
    areaInput.readOnly = boundary.geometrySurface !== undefined;
    if (areaInput.readOnly) areaInput.title = t("areaAutomatic");
    areaInput.setAttribute("aria-label", t("area"));
    areaInput.dataset.field = "areaM2";
    areaCell.append(areaInput);

    const uCell = document.createElement("td");
    const uInput = document.createElement("input");
    uInput.className = "boundary-input boundary-number";
    uInput.type = "number";
    uInput.min = "0";
    uInput.step = "any";
    uInput.inputMode = "decimal";
    uInput.value = boundary.uValueWm2K ?? "";
    uInput.readOnly = Boolean(boundary.wallAssembly);
    uInput.setAttribute("aria-label", t("uValue"));
    uInput.dataset.field = "uValueWm2K";
    uCell.append(uInput);
    mountWallAssembly(uCell, boundary, t, () => {
      uInput.readOnly = Boolean(boundary.wallAssembly);
      uInput.value = boundary.uValueWm2K ?? "";
      updateCalculations();
      scheduleSave();
    });

    const lossCell = document.createElement("td");
    lossCell.className = "row-loss";
    lossCell.dataset.lossFor = boundary.id;

    const actionCell = document.createElement("td");
    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "remove-row";
    removeButton.dataset.action = "remove";
    removeButton.textContent = t("remove");
    actionCell.append(removeButton);

    row.append(nameCell, areaCell, uCell, lossCell, actionCell);
    body.append(row);
  }
}

function render() {
  const areasChanged = syncExteriorAreas(project);
  const zone = project.building.zones[0];
  elements["project-name"].value = project.name;
  elements["zone-name"].value = zone.name;
  elements["zone-volume"].readOnly = false;
  document.getElementById("zone-volume-note").hidden = true;
  elements["zone-volume"].value = zone.volumeM3 ?? "";
  elements["zone-ach"].value = zone.airChangesPerHour ?? "";
  elements.setpoint.value = zone.setpointC ?? "";
  elements["outdoor-temperature"].value = project.conditions.outdoorTemperatureC ?? "";
  renderBoundaries();
  updateCalculations();
  const geometry = project.building.siteMeasureGeometry;
  elements["saved-plan"].hidden = !geometry;
  if (geometry) renderPlanPreview(elements["saved-plan-preview"], geometry, t);
  else elements["saved-plan-preview"].replaceChildren();
  document.getElementById("building-panel").hidden = !geometry;
  unmountWorkbench?.();
  const building = mountBuilding(document.getElementById("building-workspace"), project, t, () => {
    syncExteriorAreas(project);
    renderBoundaries();
    syncZoneVolume();
    scheduleSave();
  }, addExterior);
  unmountWorkbench = mountWorkbench(document.getElementById("analysis-workbench"), project, t, scheduleSave, () => {
    renderBoundaries();
    updateCalculations();
  }, building?.showFrame ?? (() => {}), building?.refresh ?? (() => {}));
  if (syncZoneVolume() || areasChanged) scheduleSave();
}

async function refreshProjectPicker() {
  const projects = await listProjects();
  const picker = elements["project-picker"];
  picker.replaceChildren();
  for (const savedProject of projects.sort((a, b) => a.name.localeCompare(b.name))) {
    const option = document.createElement("option");
    option.value = savedProject.id;
    option.textContent = savedProject.name;
    picker.append(option);
  }
  picker.value = project.id;
}

function formatNumber(value, digits = 1) {
  return new Intl.NumberFormat(currentLanguage === "hu" ? "hu-HU" : "en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  }).format(value);
}

function updateCalculations() {
  const result = calculateHeatLoss(project);
  for (const boundary of project.building.boundaries) {
    const cell = elements["boundary-rows"].querySelector(`[data-loss-for="${CSS.escape(boundary.id)}"]`);
    const hasValidValues = Number.isFinite(boundary.areaM2) && boundary.areaM2 >= 0 &&
      Number.isFinite(boundary.uValueWm2K) && boundary.uValueWm2K >= 0;
    if (cell) cell.textContent = hasValidValues
      ? `${formatNumber(boundary.areaM2 * boundary.uValueWm2K)} W/K`
      : t("emptyValue");
  }
  if (!result.valid) {
    elements["transmission-result"].textContent = t("emptyValue");
    elements["ventilation-result"].textContent = t("emptyValue");
    elements["design-result"].textContent = t("emptyValue");
    elements["calculation-message"].textContent = t(result.reason);
    return;
  }
  elements["transmission-result"].textContent = formatNumber(result.transmissionWPerK);
  elements["ventilation-result"].textContent = formatNumber(result.ventilationWPerK);
  elements["design-result"].textContent = formatNumber(result.designHeatLoadW, 0);
  elements["calculation-message"].textContent = "";
}

function updateProjectFromForm() {
  const zone = project.building.zones[0];
  project.name = elements["project-name"].value.trim() || t("newProjectName");
  zone.name = elements["zone-name"].value.trim() || t("newZoneName");
  zone.volumeM3 = readNumber(elements["zone-volume"]);
  zone.airChangesPerHour = readNumber(elements["zone-ach"]);
  zone.setpointC = readNumber(elements.setpoint);
  project.conditions.outdoorTemperatureC = readNumber(elements["outdoor-temperature"]);
  updateCalculations();
  scheduleSave();
}

function scheduleSave() {
  clearTimeout(saveTimer);
  elements["save-status"].textContent = t("saving");
  saveTimer = setTimeout(async () => {
    try {
      await saveCurrentProject();
    } catch (error) {
      console.error("SiteHeat project save failed", error);
      elements["save-status"].textContent = t("saveFailed");
      showToast(`${t("storageError")} ${error.message}`);
    }
  }, 350);
}

async function saveCurrentProject() {
  clearTimeout(saveTimer);
  project.updatedAt = new Date().toISOString();
  elements["save-status"].textContent = t("saving");
  await saveProject(project);
  elements["save-status"].textContent = t("saved");
  const option = Array.from(elements["project-picker"].options).find(item => item.value === project.id);
  if (option) option.textContent = project.name;
}

function addBoundary() {
  const boundary = {
    id: makeId("boundary"),
    name: t("newBoundaryName"),
    zoneId: project.building.zones[0].id,
    areaM2: null,
    uValueWm2K: null,
  };
  project.building.boundaries.push(boundary);
  renderBoundaries();
  updateCalculations();
  const input = elements["boundary-rows"].querySelector(`[data-boundary-id="${CSS.escape(boundary.id)}"] [data-field="name"]`);
  input?.focus();
  scheduleSave();
}

function addExterior(roomKey, name, group) {
  const source = JSON.stringify([roomKey, group.wallIds]);
  if (project.building.boundaries.some(boundary => boundary.geometrySource === source)) {
    throw new Error("exteriorDuplicate");
  }
  const rows = [
    { areaM2: group.opaque, name: `${name} · ${t("boundaryName")} ${group.wallIds.join(", ")}`, geometrySurface: { kind: "opaque" } },
    ...group.openings.map(o => ({ areaM2: o.areaM2, name: `${name} · ${t(o.kind)} ${o.id}`, geometrySurface: { kind: "opening", id: o.id } })),
  ];
  project.building.boundaries.push(...rows.map(row => ({
    ...row, id: makeId("boundary"), zoneId: project.building.zones[0].id, uValueWm2K: null, geometrySource: source,
  })));
  renderBoundaries();
  updateCalculations();
  scheduleSave();
}

function readBoundaryChanges(event) {
  const input = event.target.closest("[data-field]");
  const row = event.target.closest("[data-boundary-id]");
  if (!input || !row) return;
  const boundary = project.building.boundaries.find(item => item.id === row.dataset.boundaryId);
  if (!boundary) return;
  if (input.dataset.field === "areaM2" && boundary.geometrySurface !== undefined) return;
  if (input.dataset.field === "name") {
    boundary.name = input.value;
  } else {
    const value = readNumber(input);
    boundary[input.dataset.field] = value;
    input.setAttribute("aria-invalid", value === null || value < 0 ? "true" : "false");
  }
  updateCalculations();
  scheduleSave();
}

function downloadProject() {
  const blob = new Blob([serializeProject(project)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${project.name.replace(/[^\p{L}\p{N}-]+/gu, "-").replace(/^-|-$/g, "") || "siteheat-project"}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

async function importProject(file) {
  const raw = await file.text();
  let candidate = JSON.parse(raw);
  if (typeof candidate?.format === "string" && candidate.format.startsWith("sitemeasure-")) {
    if (file.size > MAX_SITE_MEASURE_BYTES) throw new Error(t("smTooLarge"));
    let geometry;
    try {
      geometry = normalizeSiteMeasure(candidate);
    } catch (error) {
      throw new Error(t(error.message), { cause: error });
    }
    const dialog = elements["plan-dialog"];
    elements["plan-source-name"].textContent = geometry.name;
    renderPlanPreview(elements["plan-preview"], geometry, t);
    dialog.returnValue = "";
    const confirmed = await new Promise(resolve => {
      dialog.addEventListener("close", () => resolve(dialog.returnValue === "save"), { once: true });
      dialog.showModal();
    });
    if (!confirmed) return;
    candidate = createLocalizedProject();
    candidate.name = geometry.name;
    candidate.sourceImport = { filename: file.name, raw };
    candidate.building.siteMeasureGeometry = geometry;
  } else if (candidate?.schemaVersion === PROJECT_SCHEMA_VERSION && candidate?.building &&
    (candidate.sourceImport !== undefined || candidate.building.siteMeasureGeometry !== undefined)) {
    const source = candidate.sourceImport;
    if (typeof source?.filename !== "string" || typeof source.raw !== "string" ||
      new TextEncoder().encode(source.raw).byteLength > MAX_SITE_MEASURE_BYTES) {
      throw new Error(t("smStructure"));
    }
    try {
      candidate.building.siteMeasureGeometry = normalizeSiteMeasure(JSON.parse(source.raw));
    } catch (error) {
      throw new Error(t("smStructure"), { cause: error });
    }
  }
  const issues = validateProject(candidate);
  if (issues.length) {
    if (candidate?.schemaVersion !== PROJECT_SCHEMA_VERSION) throw new Error(t("unsupportedVersion"));
    throw new Error(issues.join(" "));
  }
  await saveCurrentProject();
  candidate.updatedAt = new Date().toISOString();
  try {
    await saveProject(candidate);
    project = candidate;
    render();
    await refreshProjectPicker();
  } catch (error) {
    console.error("Imported project could not be saved", error);
    throw new Error(`${t("storageError")} ${error.message}`);
  }
  elements["save-status"].textContent = t("saved");
  showToast(t("projectImported"));
}

function bindEvents() {
  document.querySelectorAll(".project-panel .field-grid input, #project-name").forEach(input => {
    input.addEventListener("input", updateProjectFromForm);
  });
  elements["language-select"].addEventListener("change", event => {
    currentLanguage = event.target.value;
    translatePage();
    scheduleSave();
  });
  elements["project-picker"].addEventListener("change", async event => {
    const selectedId = event.target.value;
    if (!selectedId || selectedId === project.id) return;
    try {
      await saveCurrentProject();
      const selectedProject = await getProject(selectedId);
      if (!selectedProject) throw new Error("The selected project no longer exists in local storage.");
      const issues = validateProject(selectedProject);
      if (issues.length) throw new Error(issues.join(" "));
      project = selectedProject;
      render();
      await refreshProjectPicker();
    } catch (error) {
      console.error("Could not open the selected project", error);
      elements["project-picker"].value = project.id;
      showToast(`${t("projectOpenError")} ${error.message}`);
    }
  });
  document.getElementById("add-boundary").addEventListener("click", addBoundary);
  elements["boundary-rows"].addEventListener("input", readBoundaryChanges);
  elements["boundary-rows"].addEventListener("change", readBoundaryChanges);
  elements["boundary-rows"].addEventListener("click", event => {
    const button = event.target.closest('[data-action="remove"]');
    const row = button?.closest("[data-boundary-id]");
    if (!row) return;
    project.building.boundaries = project.building.boundaries.filter(item => item.id !== row.dataset.boundaryId);
    renderBoundaries();
    updateCalculations();
    scheduleSave();
  });
  document.getElementById("export-project").addEventListener("click", () => {
    try {
      downloadProject();
      showToast(t("projectExported"));
    } catch (error) {
      console.error("Project export failed", error);
      showToast(`${t("projectExportError")}${error.message}`);
    }
  });
  document.getElementById("import-project").addEventListener("click", () => elements["project-file"].click());
  elements["project-file"].addEventListener("change", async event => {
    const [file] = event.target.files;
    if (!file) return;
    try {
      await importProject(file);
    } catch (error) {
      console.error("Project import failed", error);
      showToast(`${t("projectImportError")}${error.message}`);
    } finally {
      event.target.value = "";
    }
  });
  document.getElementById("new-project").addEventListener("click", () => {
    if (!window.confirm(t("newProjectConfirm"))) return;
    const currentProject = project;
    const nextProject = createLocalizedProject();
    saveCurrentProject().then(() => saveProject(nextProject)).then(() => {
      project = nextProject;
      render();
      return refreshProjectPicker();
    }).catch(error => {
      project = currentProject;
      console.error("Could not create a new project", error);
      showToast(`${t("storageError")} ${error.message}`);
    });
  });
  elements["install-app"].addEventListener("click", async () => {
    if (!deferredInstallPrompt) {
      showToast(t("installNotAvailable"));
      return;
    }
    try {
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
    } catch (error) {
      console.error("App installation prompt failed", error);
      showToast(`${t("installError")} ${error.message}`);
    } finally {
      deferredInstallPrompt = null;
      elements["install-app"].hidden = true;
    }
  });
}

async function start() {
  showApplicationVersion(document.getElementById("application-version"));
  const [en, hu] = await Promise.all([
    fetch("./locales/en.json").then(response => {
      if (!response.ok) throw new Error(`Could not load English translations (${response.status}).`);
      return response.json();
    }),
    fetch("./locales/hu.json").then(response => {
      if (!response.ok) throw new Error(`Could not load Hungarian translations (${response.status}).`);
      return response.json();
    }),
  ]);
  translations.en = en;
  translations.hu = hu;
  try {
    currentLanguage = localStorage.getItem("siteheat-language") === "en" ? "en" : "hu";
  } catch (error) {
    console.warn("Could not read language preference", error);
    currentLanguage = "hu";
  }
  project = createLocalizedProject();
  bindEvents();
  translatePage();
  try {
    const previousProjects = await listProjects();
    const latest = previousProjects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (latest) {
      const stored = await getProject(latest.id);
      if (stored) {
        const issues = validateProject(stored);
        if (issues.length) throw new Error(`Saved project is invalid: ${issues.join(" ")}`);
        project = stored;
      } else {
        await saveProject(project);
      }
    } else {
      await saveProject(project);
    }
    render();
    await refreshProjectPicker();
    elements["save-status"].textContent = t("saved");
  } catch (error) {
    console.error("SiteHeat local storage initialization failed", error);
    render();
    elements["save-status"].textContent = t("saveFailed");
    showToast(`${t("storageError")} ${error.message}`);
  }
  elements["language-select"].addEventListener("change", () => {
    try { localStorage.setItem("siteheat-language", currentLanguage); }
    catch (error) { console.warn("Could not persist language preference", error); }
  });
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("./service-worker.js").catch(error => {
      console.error("Service worker registration failed", error);
    });
  }
}

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  deferredInstallPrompt = event;
  elements["install-app"].hidden = false;
});

start().catch(error => {
  console.error("SiteHeat failed to start", error);
  document.getElementById("toast").textContent = error.message;
  document.getElementById("toast").hidden = false;
});
