import { solarGain } from "./solar.mjs";

export function planarU(layers, inside, outside) {
  if (!layers.length || ![inside, outside].every(x => Number.isFinite(x) && x >= 0) ||
      layers.some(l => !Number.isFinite(l.depth) || l.depth <= 0 || !Number.isFinite(l.conductivity) || l.conductivity <= 0)) {
    throw new Error("invalidLayers");
  }
  const r = layers.reduce((sum, l) => sum + l.depth / l.conductivity, inside + outside);
  if (!Number.isFinite(r) || r <= 0) throw new Error("invalidLayers");
  return 1 / r;
}

export function dewPoint(temperature, rh) {
  if (!Number.isFinite(temperature) || temperature < -40 || temperature > 60 || !(rh > 0 && rh <= 100)) {
    throw new Error("invalidHumidity");
  }
  const alpha = Math.log(rh / 100) + 17.62 * temperature / (243.12 + temperature);
  return 243.12 * alpha / (17.62 - alpha);
}

export function simulate({ zones, links, outdoor, weather, weatherSource, hours, stepMinutes, offHours }, onProgress = () => {}) {
  const finite = Number.isFinite;
  const steps = Math.ceil(hours * 60 / stepMinutes);
  if (!Array.isArray(zones) || !zones.length || zones.length > 24 || !Array.isArray(links) ||
      ![outdoor, hours, stepMinutes, offHours].every(finite) ||
      hours <= 0 || stepMinutes <= 0 || steps > 50000 || offHours < 0 || offHours > hours ||
      zones.some(z => !z || ![z.capacity, z.loss, z.initial, z.target, z.coolTarget, z.heat, z.cool, z.gains, z.cop].every(finite) ||
        z.capacity <= 0 || z.loss < 0 || z.heat < 0 || z.cool < 0 || z.cop <= 0 || z.coolTarget < z.target) ||
      links.some(link => {
        if (!link) return true;
        const { a, b, h } = link;
        return !Number.isInteger(a) || !Number.isInteger(b) || !zones[a] || !zones[b] || a === b || !finite(h) || h < 0;
      }) ||
      (weather !== undefined && (!Array.isArray(weather) || weather.length > 20000 || weather.some((w, i) =>
        !w || !finite(w.hour) || !finite(w.temperatureC) || w.hour < 0 || (i === 0 ? w.hour !== 0 : w.hour <= weather[i - 1].hour))))) {
    throw new Error("invalidSimulation");
  }
  const windows = zones.map(z => z.solarWindows === undefined ? [] : z.solarWindows);
  if (windows.some(list => !Array.isArray(list) || list.length > 64 || list.some(window =>
    !window || ![window.azimuth, window.area, window.shgc, window.shading].every(finite) ||
    window.azimuth < 0 || window.azimuth >= 360 || window.area <= 0 ||
    window.shgc < 0 || window.shgc > 1 || window.shading < 0 || window.shading > 1))) {
    throw new Error("invalidSolarWindows");
  }
  const hasSolar = windows.some(list => list.length);
  const { start, latitude, longitude } = weatherSource ?? {};
  const weatherStart = typeof start === "string" && /(?:Z|[+-]\d{2}:\d{2})$/i.test(start) ? Date.parse(start) : NaN;
  if (hasSolar && (!finite(weatherStart) || !finite(latitude) || Math.abs(latitude) > 90 ||
      !finite(longitude) || Math.abs(longitude) > 180 || !weather?.length || hours > weather.length ||
      weather.some((row, i) => row.hour !== i || !finite(row.direct) || row.direct < 0 ||
        !finite(row.diffuse) || row.diffuse < 0))) {
    throw new Error("solarNeedsWeather");
  }
  const n = zones.length;
  let temperatures = zones.map(z => z.initial);
  const series = [{ hour: 0, temperatures }];
  let heatWh = 0, coolWh = 0, deliveredWh = 0;
  let hour = 0, iteration = 0, weatherIndex = 0;
  let solarIndex = -1, solarWatts;
  while (hour < hours) {
    const nextWeather = weather?.[weatherIndex + 1]?.hour ?? hours;
    const eventHour = Math.min(hours, hour < offHours ? offHours : hours, nextWeather);
    const nominal = hour + stepMinutes / 60;
    const tolerance = Number.EPSILON * 8 * Math.max(Math.abs(nominal), Math.abs(eventHour));
    const nextHour = nominal >= eventHour - tolerance ? eventHour : nominal;
    const dt = nextHour - hour;
    if (dt <= 0 || iteration >= 50000) throw new Error("invalidSimulation");
    const active = hour >= offHours;
    const ambient = weather?.[weatherIndex]?.temperatureC ?? outdoor;
    if (hasSolar && solarIndex !== weatherIndex) {
      const { direct, diffuse } = weather[weatherIndex];
      const time = weatherStart + weatherIndex * 3600000;
      solarWatts = windows.map(list => list.reduce((total, window) =>
        total + solarGain({ ...window, time, latitude, longitude, direct, diffuse }).watts, 0));
      solarIndex = weatherIndex;
    }
    const matrix = zones.map((z, i) => {
      const row = Array(n + 1).fill(0);
      const thermal = z.capacity / dt;
      row[i] = thermal + z.loss;
      const heat = active && temperatures[i] < z.target ? Math.min(z.heat, (z.target - temperatures[i]) * thermal) : 0;
      const cool = temperatures[i] > z.coolTarget ? Math.min(z.cool, (temperatures[i] - z.coolTarget) * thermal) : 0;
      heatWh += heat * dt; coolWh += cool * dt; deliveredWh += (heat + cool) * dt / z.cop;
      row[n] = thermal * temperatures[i] + z.loss * ambient + z.gains + (solarWatts?.[i] ?? 0) + heat - cool;
      return row;
    });
    for (const { a, b, h } of links) {
      matrix[a][a] += h; matrix[b][b] += h; matrix[a][b] -= h; matrix[b][a] -= h;
    }
    // The implicit system is positive definite for positive zone capacities.
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const ratio = matrix[j][i] / matrix[i][i];
        for (let k = i + 1; k <= n; k++) matrix[j][k] -= ratio * matrix[i][k];
      }
    }
    temperatures = Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      let rhs = matrix[i][n];
      for (let j = i + 1; j < n; j++) rhs -= matrix[i][j] * temperatures[j];
      temperatures[i] = rhs / matrix[i][i];
    }
    if (![...temperatures, heatWh, coolWh, deliveredWh].every(finite)) throw new Error("invalidSimulation");
    hour = nextHour;
    if (hour === nextWeather) weatherIndex++;
    series.push({ hour, temperatures });
    if (++iteration % 50 === 0) onProgress(hour / hours);
  }
  return { series, heatWh, coolWh, deliveredWh };
}
