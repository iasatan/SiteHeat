import { dewPoint, planarU } from "./network.mjs";
import { compareTemperatures, fitPassiveTimeConstant, mergeObservations, migrateSensorSeries, parseObservations } from "./observations.mjs";
import { calculateHeatLoss, roomEnvelopeLoss } from "./heat-loss.mjs";
import { solarGain } from "./solar.mjs";
import { downloadWeather } from "./weather.mjs";
import { mountNetworkEditor } from "./network-editor.mjs";
import { planRooms, sensorPosition } from "../building/model.mjs";

export function mountWorkbench(container, project, t, changed, updateBoundaries, showFrame, refreshBuilding) {
  const data = project.analysis ?? {};
  const persist = () => { project.analysis = data; changed(); };
  container.replaceChildren();
  let worker, result, configuration, weatherRequest;
  const node = (parent, tag, text) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    parent.append(element);
    return element;
  };
  const details = (label, note) => {
    const item = node(container, "details");
    node(item, "summary", t(label));
    const p = node(item, "p", t(note)); p.className = "section-note";
    return item;
  };
  const field = (parent, label, tag, value, type) => {
    const wrap = node(parent, "label", t(label)); wrap.className = "field";
    const control = node(wrap, tag);
    if (type) control.type = type;
    if (value != null) control.value = value;
    return control;
  };
  const button = (parent, label, run) => {
    const control = node(parent, "button", t(label));
    control.type = "button"; control.className = "button button-secondary";
    control.addEventListener("click", run);
    return control;
  };
  const status = parent => {
    const element = node(parent, "p"); element.setAttribute("role", "status");
    return element;
  };
  const format = new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 3 });
  const f = x => format.format(x);
  const error = (output, e) => { output.textContent = `${t("analysisError")} ${t(e.message)}`; };
  const material = details("assemblies", "assembliesNote");
  const assembly = field(material, "layerInput", "textarea", data.layers ?? "0.24,0.45\n0.12,0.036");
  const films = field(material, "filmInput", "input", data.films ?? "0.13,0.04");
  const uOut = status(material);
  function assemblyU() {
      const layers = assembly.value.trim().split(/\r?\n/).map(line => {
        const cells = line.split(",");
        if (cells.length !== 2) throw new Error("invalidLayers");
        const [depth, conductivity] = cells.map(Number);
        return { depth, conductivity };
      });
      const cells = films.value.split(",");
      if (cells.length !== 2 || cells.some(cell => !cell.trim())) throw new Error("invalidLayers");
      const u = planarU(layers, ...cells.map(Number));
      data.layers = assembly.value;
      data.films = films.value;
      return u;
  }
  button(material, "calculateU", () => {
    try {
      uOut.textContent = `${f(assemblyU())} W/m²K`;
      persist();
    } catch (e) { error(uOut, e); }
  });
  const boundarySelect = field(material, "boundaryName", "select");
  boundarySelect.addEventListener("focus", () => {
    const previous = boundarySelect.value;
    boundarySelect.replaceChildren(new Option(t("chooseBoundary"), ""));
    for (const boundary of project.building.boundaries) boundarySelect.add(new Option(boundary.name, boundary.id));
    boundarySelect.value = project.building.boundaries.some(b => b.id === previous) ? previous : "";
  });
  boundarySelect.add(new Option(t("chooseBoundary"), ""));
  button(material, "applyU", () => {
    try {
      const boundary = project.building.boundaries.find(item => item.id === boundarySelect.value);
      if (!boundary) throw new Error("chooseBoundary");
      const u = assemblyU();
      delete boundary.wallAssembly;
      boundary.uValueWm2K = u;
      uOut.textContent = `${boundary.name}: ${f(u)} W/m²K`;
      updateBoundaries();
      persist();
    } catch (e) { error(uOut, e); }
  });
  const moisture = details("moisture", "moistureNote");
  const air = field(moisture, "initialTemp", "input", "", "number");
  const rh = field(moisture, "humidityInput", "input", "", "number");
  const surface = field(moisture, "surfaceTemp", "input", "", "number");
  const moistureOut = status(moisture);
  button(moisture, "calculateDew", () => {
    try {
      const dew = dewPoint(air.valueAsNumber, rh.valueAsNumber);
      if (!Number.isFinite(surface.valueAsNumber)) throw new Error("invalidHumidity");
      moistureOut.textContent = `${f(dew)} °C · ${t(surface.valueAsNumber <= dew ? "condensationRisk" : "noCondensationRisk")}`;
    } catch (e) { error(moistureOut, e); }
  });

  const solar = details("solar", "solarNote");
  const sunTime = field(solar, "simulationStart", "input", data.solar?.time ?? "");
  const solarFields = {};
  for (const key of ["latitude", "longitude", "north", "azimuth", "direct", "diffuse", "glassArea", "shgc", "shading"]) {
    solarFields[key] = field(solar, key, "input", data.solar?.[key], "number");
    solarFields[key].step = "any";
  }
  const solarOut = status(solar);
  button(solar, "calculateSolar", () => {
    try {
      const values = Object.fromEntries(Object.entries(solarFields).map(([key, control]) => [key, control.valueAsNumber]));
      if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(sunTime.value)) throw new Error("invalidSolar");
      const output = solarGain({ ...values, time: Date.parse(sunTime.value), azimuth: values.azimuth + values.north, area: values.glassArea });
      solarOut.textContent = `${f(output.watts)} W · ${t("sunElevation")}: ${f(output.elevation)}°`;
      data.solar = { ...values, time: sunTime.value };
      persist();
    } catch (e) { error(solarOut, e); }
  });

  const dynamic = details("simulation", "simulationNote");
  const refreshEditor = mountNetworkEditor(dynamic, t, () => input.value.trim()
    ? JSON.parse(input.value) : { zones: [{}], links: [] }, settings => {
    if (worker) return false;
    input.value = JSON.stringify(settings, null, 2);
    applySimulationInput();
    return true;
  }, () => {
    const loss = calculateHeatLoss(project);
    return loss.valid ? loss.heatLossCoefficientWPerK : null;
  }, project.building.siteMeasureGeometry ? (zone, airChanges) => roomEnvelopeLoss(project, zone, airChanges) : null);
  const input = field(dynamic, "simulationInput", "textarea", data.simulation ?? "");
  input.rows = 13;
  input.spellcheck = false;
  function applySimulationInput() {
    data.simulation = input.value;
    clearResult();
    summary.textContent = "";
    showComparison();
    persist();
  }
  input.addEventListener("change", () => {
    applySimulationInput();
    refreshEditor();
  });
  button(dynamic, "exampleInputs", () => {
    if (worker) return;
    const heatLoss = calculateHeatLoss(project);
    input.value = JSON.stringify({
      outdoor: project.conditions.outdoorTemperatureC ?? 0, hours: 24, stepMinutes: 10, offHours: 6,
      zones: [{ name: project.building.zones[0].name, capacity: 3500, loss: heatLoss.valid ? heatLoss.heatLossCoefficientWPerK : 100,
        initial: 20, target: 20, coolTarget: 25, heat: 4500, cool: 0, gains: 0, cop: 2.5 }],
      links: [],
    }, null, 2);
    input.dispatchEvent(new Event("change"));
  });
  const tools = node(dynamic, "div"); tools.className = "button-row";
  const run = button(tools, "runSimulation", () => {
    try {
      configuration = JSON.parse(input.value);
      clearResult();
      showComparison();
      worker = new Worker(new URL("../workers/simulation.mjs", import.meta.url), { type: "module" });
      run.disabled = true;
      input.disabled = true;
      cancel.disabled = false;
      summary.textContent = t("running");
      worker.onmessage = ({ data: message }) => {
        if (message.progress !== undefined) {
          summary.textContent = `${t("running")} ${Math.floor(message.progress * 100)}%`;
          return;
        }
        stop();
        if (message.error) return error(summary, new Error(message.error));
        result = message.result;
        summary.textContent = energy(result);
        frame.disabled = false;
        frame.max = result.series.length - 1;
        frame.value = frame.max;
        updateFrame();
        plot(result.series);
        showComparison();
      };
      worker.onerror = e => { stop(); error(summary, e); };
      worker.postMessage(configuration);
    } catch (e) { stop(); error(summary, e); }
  });
  const cancel = button(tools, "cancelSimulation", () => { stop(); summary.textContent = t("cancelled"); });
  cancel.disabled = true;
  function stop() { worker?.terminate(); worker = null; run.disabled = false; input.disabled = false; cancel.disabled = true; }
  const summary = status(dynamic);
  const frame = field(dynamic, "temperatureFrame", "input", 0, "range");
  frame.min = 0; frame.max = 0; frame.disabled = true;
  const frameOut = status(dynamic);
  function updateFrame() {
    const current = result.series[Number(frame.value)];
    frameOut.textContent = `${f(current.hour)} h · ${current.temperatures.map((value, i) =>
      `${configuration.zones[i].name ?? i + 1}: ${f(value)} °C`).join(" · ")}`;
    showFrame(current.temperatures);
  }
  frame.addEventListener("input", updateFrame);
  function clearResult() {
    result = null;
    frame.disabled = true;
    frameOut.textContent = "";
    showFrame(null);
    plot([]);
  }
  const chart = node(dynamic, "canvas");
  chart.className = "analysis-chart"; chart.width = 720; chart.height = 260;
  chart.setAttribute("aria-label", t("temperatureChart"));
  function energy(value) {
    return `${t("heatEnergy")}: ${f(value.heatWh / 1000)} kWh · ${t("coolEnergy")}: ${f(value.coolWh / 1000)} kWh · ${t("deliveredEnergy")}: ${f(value.deliveredWh / 1000)} kWh`;
  }
  function plot(series, key = "temperatures", times = "hour", overlay = []) {
    const ctx = chart.getContext("2d");
    ctx.clearRect(0, 0, chart.width, chart.height);
    if (!series.length) return;
    const rows = series.filter((_, i) => i % Math.max(1, Math.floor(series.length / 600)) === 0 || i === series.length - 1);
    let max = -Infinity, min = Infinity;
    for (const row of rows) for (const value of row[key]) {
      max = Math.max(max, value); min = Math.min(min, value);
    }
    for (const { value } of overlay) {
      max = Math.max(max, value); min = Math.min(min, value);
    }
    max += 0.5; min -= 0.5;
    const start = rows[0][times], end = rows.at(-1)[times];
    const x = hour => 50 + (hour - start) / (end - start || 1) * 650;
    const y = v => 230 - (v - min) / (max - min) * 208;
    ctx.fillStyle = "#172b3a"; ctx.font = "13px sans-serif";
    ctx.fillText(f(max), 4, 23); ctx.fillText(f(min), 4, 233);
    ctx.strokeStyle = "#8b9ea5"; ctx.strokeRect(50, 22, 650, 208);
    for (let i = 0; i < rows[0][key].length; i++) {
      ctx.strokeStyle = `hsl(${i * 137 % 360} 72% 36%)`;
      ctx.beginPath();
      rows.forEach((row, index) => {
        if (index === 0) ctx.moveTo(x(row[times]), y(row[key][i]));
        else ctx.lineTo(x(row[times]), y(row[key][i]));
      });
      ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fillText(String(i + 1), 54 + i * 25, 251);
    }
    ctx.fillStyle = "#172b3a";
    for (const point of overlay) ctx.fillRect(x(point.hour) - 2, y(point.value) - 2, 4, 4);
  }

  const sensors = details("sensors", "sensorsNote");
  const sensorSeries = migrateSensorSeries(data);
  let selectedSensor = sensorSeries[0];
  const sensorSelect = field(sensors, "selectedSensor", "select");
  button(sensors, "addSensor", () => {
    selectedSensor = { name: "", measurements: [], start: "", zone: null, passiveEnd: "" };
    sensorSeries.push(selectedSensor);
    data.sensors = sensorSeries;
    persist();
    refreshSensor();
    name.focus();
  });
  const sensorFields = node(sensors, "fieldset");
  node(sensorFields, "legend", t("sensorSettings"));
  const name = field(sensorFields, "sensorName", "input");
  const rooms = project.building.siteMeasureGeometry ? planRooms(project.building.siteMeasureGeometry) : [];
  const placement = node(sensorFields, "fieldset");
  node(placement, "legend", t("sensorPlacement"));
  node(placement, "p", t("sensorPlacementNote")).className = "section-note";
  placement.hidden = !rooms.length;
  const roomSelect = field(placement, "smRoom", "select");
  roomSelect.add(new Option(t("sensorNotPlaced"), ""));
  for (const { key, building, floor, room } of rooms) {
    roomSelect.add(new Option(`${building.name} / ${floor.name} / ${room.name}`, key));
  }
  const coordinates = node(placement, "div");
  coordinates.className = "field-grid";
  const positionFields = Object.fromEntries(["x", "y", "z"].map(axis => {
    const control = field(coordinates, `sensorPosition_${axis}`, "input", null, "number");
    control.step = "any";
    return [axis, control];
  }));
  function refreshPosition() {
    roomSelect.value = selectedSensor?.placement?.roomKey ?? "";
    for (const [axis, control] of Object.entries(positionFields)) control.value = selectedSensor?.placement?.[axis] ?? "";
    coordinates.classList.toggle("field-grid", Boolean(roomSelect.value));
    coordinates.hidden = !roomSelect.value;
  }
  roomSelect.addEventListener("change", () => {
    if (roomSelect.value) selectedSensor.placement = { roomKey: roomSelect.value, x: null, y: null, z: null };
    else delete selectedSensor.placement;
    positionOut.textContent = "";
    refreshPosition(); persist(); refreshBuilding();
  });
  const positionOut = status(placement);
  button(coordinates, "applySensorPosition", () => {
    const value = { roomKey: roomSelect.value, ...Object.fromEntries(Object.entries(positionFields)
      .map(([axis, control]) => [axis, control.valueAsNumber])) };
    const room = rooms.find(r => r.key === value.roomKey);
    if (!room || !sensorPosition(room, project.building.layout ?? {}, value)) {
      positionOut.textContent = t("invalidSensorPosition");
      return;
    }
    selectedSensor.placement = value;
    positionOut.textContent = t("saved");
    persist(); refreshBuilding();
  });
  const file = field(sensorFields, "measurementFile", "input", null, "file");
  file.accept = ".csv,.json";
  const sensorOut = status(sensors);
  const sensorChart = node(sensors, "canvas");
  sensorChart.className = "analysis-chart"; sensorChart.width = 720; sensorChart.height = 260;
  name.addEventListener("change", () => { selectedSensor.name = name.value; persist(); refreshSensorPicker(); refreshBuilding(); });
  const sensorMetric = field(sensorFields, "sensorMetric", "select");
  sensorMetric.add(new Option(t("initialTemp"), "temperatureC"));
  sensorMetric.add(new Option(t("humidityInput"), "humidity"));
  function plotSensor() {
    const key = sensorMetric.value;
    const readings = (selectedSensor?.measurements ?? []).filter(p => Number.isFinite(p[key]));
    const ctx = sensorChart.getContext("2d");
    ctx.clearRect(0, 0, 720, 260);
    sensorChart.hidden = !readings.length;
    sensorChart.setAttribute("aria-label", sensorMetric.selectedOptions[0].text);
    if (!readings.length) return;
    let min = Infinity, max = -Infinity;
    for (const p of readings) { min = Math.min(min, p[key]); max = Math.max(max, p[key]); }
    const t0 = readings[0].time, t1 = readings.at(-1).time;
    ctx.fillStyle = "#172b3a"; ctx.font = "13px sans-serif";
    ctx.fillText(`min ${f(min)} · max ${f(max)}`, 15, 20);
    ctx.fillStyle = "#11776f";
    for (const p of readings) {
      const x = 20 + (p.time - t0) / (t1 - t0 || 1) * 680;
      const y = 240 - (p[key] - min + 0.5) / (max - min + 1) * 210;
      ctx.fillRect(x, y, 3, 3);
    }
  }
  sensorMetric.addEventListener("change", plotSensor);
  const start = field(sensorFields, "simulationStart", "input");
  const zoneIndex = field(sensorFields, "observedZone", "input", null, "number");
  zoneIndex.min = 1; zoneIndex.step = 1;
  start.addEventListener("change", () => {
    selectedSensor.start = start.value.trim();
    clearSensorFit();
    persist(); showComparison();
  });
  zoneIndex.addEventListener("change", () => {
    if (!zoneIndex.reportValidity()) {
      zoneIndex.value = selectedSensor.zone ?? "";
      return;
    }
    selectedSensor.zone = Number.isSafeInteger(zoneIndex.valueAsNumber) ? zoneIndex.valueAsNumber : null;
    zoneIndex.value = selectedSensor.zone ?? "";
    clearSensorFit();
    persist(); showComparison();
  });
  function refreshSensorPicker() {
    sensorSelect.replaceChildren(...sensorSeries.map((sensor, i) =>
      new Option(sensor.name.trim() || `${t("sensorName")} ${i + 1}`, i)));
    sensorSelect.disabled = !sensorSeries.length;
    sensorSelect.selectedIndex = sensorSeries.indexOf(selectedSensor);
  }
  function refreshSensor() {
    refreshSensorPicker();
    sensorFields.hidden = !selectedSensor;
    name.value = selectedSensor?.name ?? "";
    start.value = selectedSensor?.start ?? "";
    zoneIndex.value = selectedSensor?.zone ?? "";
    positionOut.textContent = "";
    refreshPosition();
    end.value = selectedSensor?.passiveEnd ?? "";
    showFit(selectedSensor?.fit);
    showComparison(); plotSensor();
  }
  sensorSelect.addEventListener("change", () => {
    selectedSensor = sensorSeries[sensorSelect.selectedIndex];
    refreshSensor();
  });
  button(sensorFields, "removeSensor", () => {
    if (!window.confirm(t("removeSensorConfirm"))) return;
    const index = sensorSeries.indexOf(selectedSensor);
    sensorSeries.splice(index, 1);
    selectedSensor = sensorSeries[Math.min(index, sensorSeries.length - 1)];
    persist();
    refreshSensor();
    refreshBuilding();
  });
  function showComparison() {
    if (result) plot(result.series);
    const readings = selectedSensor?.measurements;
    if (!readings?.length) { sensorOut.textContent = ""; return; }
    const last = readings.at(-1);
    sensorOut.textContent = `${readings.length} · ${new Date(last.time).toISOString()} · ${last.temperatureC ?? "—"} °C · ${last.humidity ?? "—"}%`;
    if (!result) return;
    const when = Date.parse(selectedSensor.start || configuration?.weatherSource?.start);
    const i = selectedSensor.zone - 1;
    if (!Number.isFinite(when) || !configuration?.zones[i]) {
      sensorOut.textContent += ` · ${t("sensorNeedsAlignment")}`;
      return;
    }
    const compare = compareTemperatures(result, readings, when, i);
    sensorOut.textContent += compare
      ? ` · n=${compare.count} · MAE ${f(compare.mae)} °C · RMSE ${f(compare.rmse)} °C · ${t("bias")}: ${f(compare.bias)} °C`
      : ` · ${t("noOverlap")}`;
    if (compare) {
      const overlay = readings.map(point => ({ hour: (point.time - when) / 3600000, value: point.temperatureC }))
        .filter(point => Number.isFinite(point.value) && point.hour >= 0 && point.hour <= result.series.at(-1).hour);
      plot(result.series, "temperatures", "hour", overlay);
    }
  }
  file.addEventListener("change", async () => {
    const source = file.files[0], target = selectedSensor;
    if (!source || !target) return;
    file.disabled = true;
    try {
      const observations = parseObservations(await source.text());
      if (!container.contains(sensors) || !sensorSeries.includes(target)) return;
      target.measurements = mergeObservations(target.measurements, observations);
      delete target.fit;
      persist();
      refreshBuilding();
      if (target === selectedSensor) { showComparison(); plotSensor(); showFit(); }
    } catch (e) {
      if (container.contains(sensors)) error(sensorOut, e);
    } finally { file.value = ""; file.disabled = false; }
  });

  const weather = details("weather", "weatherNote");
  const weatherFile = field(weather, "measurementFile", "input", null, "file");
  weatherFile.accept = ".csv,.json";
  const weatherOut = status(weather);
  function applyWeather(rows, source, location) {
    if (worker || rows.length > 20000 || rows.some(row => row.temperatureC === null)) throw new Error("weatherCannotApply");
    const settings = JSON.parse(input.value);
    if (!settings || typeof settings !== "object" || Array.isArray(settings) || !Array.isArray(settings.zones)) {
      throw new Error("invalidSimulation");
    }
    const first = rows[0].time;
    const startTime = new Date(first).toISOString();
    settings.weather = rows.map(({ time, temperatureC, direct, diffuse }) => ({
      hour: (time - first) / 3600000, temperatureC, ...(direct !== undefined ? { direct, diffuse } : {}),
    }));
    settings.weatherSource = { source, start: startTime, ...location };
    input.value = JSON.stringify(settings, null, 2);
    input.dispatchEvent(new Event("change"));
    weatherOut.textContent = `${source} · ${rows.length} · ${startTime}`;
  }
  weatherFile.addEventListener("change", async () => {
    if (!weatherFile.files[0]) return;
    const selected = weatherFile.files[0];
    try {
      const rows = parseObservations(await selected.text());
      if (container.contains(weather)) applyWeather(rows, selected.name);
    } catch (e) { error(weatherOut, e); }
    finally { weatherFile.value = ""; }
  });
  const notice = node(weather, "p", t("weatherPrivacy"));
  notice.className = "section-note";
  const latitude = field(weather, "latitude", "input", data.solar?.latitude, "number");
  const longitude = field(weather, "longitude", "input", data.solar?.longitude, "number");
  latitude.step = longitude.step = "any";
  const from = field(weather, "weatherFrom", "input", null, "date");
  const to = field(weather, "weatherTo", "input", null, "date");
  const radiation = field(weather, "weatherRadiation", "input", null, "checkbox");
  const fetchWeather = button(weather, "weatherDownload", async () => {
    const controller = new AbortController();
    weatherRequest = controller;
    fetchWeather.disabled = true;
    const originalInput = input.value;
    weatherOut.textContent = t("weatherLoading");
    try {
      const location = { latitude: latitude.valueAsNumber, longitude: longitude.valueAsNumber };
      const rows = await downloadWeather({
        ...location, from: from.value, to: to.value, radiation: radiation.checked,
      }, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
      if (controller.signal.aborted) return;
      if (input.value !== originalInput) throw new Error("weatherCannotApply");
      applyWeather(rows, "Open-Meteo", location);
    } catch (e) {
      if (!controller.signal.aborted) {
        console.error("Weather download failed", e);
        error(weatherOut, e instanceof TypeError || e.name === "TimeoutError" ? new Error("weatherUnavailable") : e);
      }
    } finally {
      fetchWeather.disabled = false;
      weatherRequest = undefined;
    }
  });

  const calibration = details("calibration", "calibrationNote");
  const end = field(calibration, "passiveEnd", "input");
  const fitOut = status(calibration);
  const showFit = fit => {
    fitOut.textContent = fit ? `τ = ${f(fit.hours)} h · RMSE ${f(fit.rmse)} °C · n=${fit.count}` : "";
  };
  function clearSensorFit() {
    delete selectedSensor.fit;
    showFit();
  }
  refreshSensor();
  button(calibration, "fitPassive", () => {
    try {
      const settings = JSON.parse(input.value);
      const i = (selectedSensor?.zone ?? 0) - 1;
      if (!settings.zones?.[i] || !selectedSensor?.measurements.length || settings.weather?.length) throw new Error("invalidFit");
      const fit = fitPassiveTimeConstant(selectedSensor.measurements, Date.parse(selectedSensor.start), Date.parse(end.value), settings.zones[i].initial, settings.outdoor);
      selectedSensor.passiveEnd = end.value;
      selectedSensor.fit = { ...fit, start: selectedSensor.start, end: end.value, initial: settings.zones[i].initial, outdoor: settings.outdoor, zone: i };
      persist(); showFit(fit);
    } catch (e) { error(fitOut, e); }
  });

  const scenarios = details("scenarios", "scenariosNote");
  const scenarioName = field(scenarios, "scenarioName", "input", "");
  const tariff = field(scenarios, "tariff", "input", data.tariff, "number");
  tariff.step = "any"; tariff.min = "0";
  const resultList = node(scenarios, "ul");
  const scenarioOut = status(scenarios);
  function list() {
    resultList.replaceChildren();
    for (const scenario of data.scenarios ?? []) {
      const cost = Number.isFinite(data.tariff) ? ` · ${t("periodCost")}: ${f(scenario.deliveredWh / 1000 * data.tariff)}` : "";
      const item = node(resultList, "li", `${scenario.name} · ${energy(scenario)}${cost}`);
      button(item, "loadScenario", () => {
        if (worker) return;
        input.value = scenario.input;
        input.dispatchEvent(new Event("change"));
        dynamic.open = true;
      });
    }
  }
  tariff.addEventListener("change", () => {
    if (!tariff.reportValidity()) return;
    data.tariff = Number.isFinite(tariff.valueAsNumber) ? tariff.valueAsNumber : null;
    persist(); list();
  });
  button(scenarios, "saveScenario", () => {
    if (!result || !scenarioName.value.trim()) {
      scenarioOut.textContent = t("scenarioNeedsRun");
      return;
    }
    const { heatWh, coolWh, deliveredWh } = result;
    (data.scenarios ??= []).push({ name: scenarioName.value.trim(), heatWh, coolWh, deliveredWh, input: JSON.stringify(configuration, null, 2) });
    persist(); list(); scenarioOut.textContent = t("saved");
  });
  button(container, "printReport", () => {
    for (const item of container.querySelectorAll("details")) item.open = true;
    window.print();
  });
  list();
  return () => { weatherRequest?.abort(); stop(); };
}
