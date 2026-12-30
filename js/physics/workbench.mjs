import { dewPoint, planarU } from "./network.mjs";
import { compareTemperatures, fitPassiveTimeConstant, parseObservations } from "./observations.mjs";
import { calculateHeatLoss } from "./heat-loss.mjs";
import { solarGain } from "./solar.mjs";

export function mountWorkbench(container, project, t, changed, updateBoundaries, showFrame) {
  const data = project.analysis ?? {};
  const persist = () => { project.analysis = data; changed(); };
  container.replaceChildren();
  let worker, result, configuration;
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
  const input = field(dynamic, "simulationInput", "textarea", data.simulation ?? "");
  input.rows = 13;
  input.spellcheck = false;
  input.addEventListener("change", () => {
    data.simulation = input.value;
    clearResult();
    summary.textContent = "";
    showComparison();
    persist();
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
    const points = [...rows.flatMap(row => row[key]), ...overlay.map(point => point.value)].filter(Number.isFinite);
    if (!points.length) return;
    const max = Math.max(...points) + 0.5, min = Math.min(...points) - 0.5;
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
  const name = field(sensors, "sensorName", "input", data.sensorName ?? "");
  const file = field(sensors, "measurementFile", "input", null, "file");
  file.accept = ".csv,.json";
  const sensorOut = status(sensors);
  const sensorChart = node(sensors, "canvas");
  sensorChart.className = "analysis-chart"; sensorChart.width = 720; sensorChart.height = 260;
  name.addEventListener("change", () => { data.sensorName = name.value; persist(); });
  const sensorMetric = field(sensors, "sensorMetric", "select");
  sensorMetric.add(new Option(t("initialTemp"), "temperatureC"));
  sensorMetric.add(new Option(t("humidityInput"), "humidity"));
  function plotSensor() {
    const key = sensorMetric.value;
    const readings = (data.measurements ?? []).filter(p => Number.isFinite(p[key]));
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
  const start = field(sensors, "simulationStart", "input", data.start ?? "");
  const zoneIndex = field(sensors, "observedZone", "input", data.zone ?? 1, "number");
  zoneIndex.min = 1; zoneIndex.step = 1;
  for (const [control, key] of [[start, "start"], [zoneIndex, "zone"]]) {
    control.addEventListener("change", () => { data[key] = control.value; persist(); showComparison(); });
  }
  function showComparison() {
    if (!data.measurements?.length) { sensorOut.textContent = ""; return; }
    const last = data.measurements.at(-1);
    const latest = `${data.measurements.length} · ${new Date(last.time).toISOString()} · ${last.temperatureC ?? "—"} °C · ${last.humidity ?? "—"}%`;
    sensorOut.textContent = latest;
    if (result) plot(result.series);
    const when = Date.parse(start.value);
    const i = Number(zoneIndex.value) - 1;
    if (!result || !Number.isFinite(when) || !Number.isInteger(i) || !configuration?.zones[i]) return;
    const compare = compareTemperatures(result, data.measurements, when, i);
    sensorOut.textContent += compare
      ? ` · n=${compare.count} · MAE ${f(compare.mae)} °C · RMSE ${f(compare.rmse)} °C · ${t("bias")}: ${f(compare.bias)} °C`
      : ` · ${t("noOverlap")}`;
    if (compare) {
      const overlay = data.measurements.map(point => ({ hour: (point.time - when) / 3600000, value: point.temperatureC }))
        .filter(point => Number.isFinite(point.value) && point.hour >= 0 && point.hour <= result.series.at(-1).hour);
      plot(result.series, "temperatures", "hour", overlay);
    }
  }
  file.addEventListener("change", async () => {
    if (!file.files[0]) return;
    try {
      const observations = parseObservations(await file.files[0].text());
      const merged = new Map((data.measurements ?? []).map(row => [row.time, row]));
      for (const row of observations) {
        const prior = merged.get(row.time);
        if (prior && ["temperatureC", "humidity"].some(key => prior[key] !== null && row[key] !== null && prior[key] !== row[key])) {
          throw new Error("measurementConflict");
        }
        merged.set(row.time, { time: row.time, temperatureC: row.temperatureC ?? prior?.temperatureC ?? null,
          humidity: row.humidity ?? prior?.humidity ?? null });
      }
      data.measurements = [...merged.values()].sort((a, b) => a.time - b.time);
      persist(); showComparison(); plotSensor();
    } catch (e) { error(sensorOut, e); }
    finally { file.value = ""; }
  });
  showComparison();
  plotSensor();

  const weather = details("weather", "weatherNote");
  const weatherFile = field(weather, "measurementFile", "input", null, "file");
  weatherFile.accept = ".csv,.json";
  const weatherOut = status(weather);
  weatherFile.addEventListener("change", async () => {
    if (!weatherFile.files[0] || worker) return;
    try {
      const rows = parseObservations(await weatherFile.files[0].text());
      if (rows.some(row => row.temperatureC === null)) throw new Error("invalidMeasurements");
      const settings = JSON.parse(input.value);
      settings.weather = rows.map(row => ({ hour: (row.time - rows[0].time) / 3600000, temperatureC: row.temperatureC }));
      input.value = JSON.stringify(settings, null, 2);
      input.dispatchEvent(new Event("change"));
      start.value = new Date(rows[0].time).toISOString();
      start.dispatchEvent(new Event("change"));
      weatherOut.textContent = `${rows.length} · ${start.value}`;
    } catch (e) { error(weatherOut, e); }
    finally { weatherFile.value = ""; }
  });

  const calibration = details("calibration", "calibrationNote");
  const end = field(calibration, "passiveEnd", "input", data.passiveEnd ?? "");
  const fitOut = status(calibration);
  const showFit = fit => {
    fitOut.textContent = fit ? `τ = ${f(fit.hours)} h · RMSE ${f(fit.rmse)} °C · n=${fit.count}` : "";
  };
  showFit(data.fit);
  button(calibration, "fitPassive", () => {
    try {
      const settings = JSON.parse(input.value);
      const i = Number(zoneIndex.value) - 1;
      if (!settings.zones?.[i] || !data.measurements || settings.weather?.length) throw new Error("invalidFit");
      const fit = fitPassiveTimeConstant(data.measurements, Date.parse(start.value), Date.parse(end.value), settings.zones[i].initial, settings.outdoor);
      data.passiveEnd = end.value;
      data.fit = { ...fit, start: start.value, end: end.value, initial: settings.zones[i].initial, outdoor: settings.outdoor, zone: i };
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
    tariff.addEventListener("change", () => {
      if (!tariff.reportValidity()) return;
      data.tariff = Number.isFinite(tariff.valueAsNumber) ? tariff.valueAsNumber : null;
      persist(); list();
    });
  }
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
  return stop;
}
