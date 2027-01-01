export function migrateSensorSeries(data) {
  if (data.sensors !== undefined) return data.sensors;
  const { sensorName, measurements, start, zone, passiveEnd, fit } = data;
  if ([sensorName, measurements, start, zone, passiveEnd, fit].every(value => value === undefined)) return [];
  data.sensors = [{
    name: sensorName ?? "", measurements: measurements ?? [], start: start ?? "",
    zone: Number.isSafeInteger(Number(zone)) && Number(zone) > 0 ? Number(zone) : zone === undefined ? 1 : null,
    passiveEnd: passiveEnd ?? "", fit,
  }];
  for (const key of ["sensorName", "measurements", "start", "zone", "passiveEnd", "fit"]) delete data[key];
  return data.sensors;
}

export function mergeObservations(existing, incoming) {
  const merged = new Map(existing.map(row => [row.time, row]));
  for (const row of incoming) {
    const prior = merged.get(row.time);
    if (prior && ["temperatureC", "humidity"].some(key => prior[key] !== null && row[key] !== null && prior[key] !== row[key])) {
      throw new Error("measurementConflict");
    }
    merged.set(row.time, { time: row.time, temperatureC: row.temperatureC ?? prior?.temperatureC ?? null,
      humidity: row.humidity ?? prior?.humidity ?? null });
  }
  return [...merged.values()].sort((a, b) => a.time - b.time);
}

export function parseObservations(raw) {
  let records;
  if (raw.trimStart().startsWith("[")) records = JSON.parse(raw);
  else {
    const [header, ...rows] = raw.trim().split(/\r?\n/);
    const fields = header.split(",").map(s => s.trim());
    if (new Set(fields).size !== fields.length || !fields.includes("timestamp") ||
      (!fields.includes("temperatureC") && !fields.includes("humidity"))) throw new Error("invalidMeasurements");
    records = rows.filter(row => row.trim()).map(row => {
      const cells = row.split(",").map(s => s.trim());
      if (cells.length !== fields.length) throw new Error("invalidMeasurements");
      return Object.fromEntries(fields.map((key, i) => [key, key === "timestamp" ? cells[i] : cells[i] === "" ? null : Number(cells[i])]));
    });
  }
  if (!Array.isArray(records) || !records.length || records.length > 50000) throw new Error("invalidMeasurements");
  const data = records.map(row => {
    if (!row || typeof row.timestamp !== "string" ||
      !/T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/i.test(row.timestamp)) throw new Error("invalidMeasurements");
    const time = Date.parse(row.timestamp);
    const temperatureC = row.temperatureC ?? null;
    const humidity = row.humidity ?? null;
    if (!Number.isFinite(time) || (temperatureC === null && humidity === null) ||
      (temperatureC !== null && !Number.isFinite(temperatureC)) ||
      (humidity !== null && !(Number.isFinite(humidity) && humidity >= 0 && humidity <= 100))) throw new Error("invalidMeasurements");
    return { time, temperatureC, humidity };
  }).sort((a, b) => a.time - b.time);
  if (data.some((row, i) => i && row.time === data[i - 1].time)) throw new Error("invalidMeasurements");
  return data;
}

export function compareTemperatures(result, observations, startTime, zone = 0) {
  let count = 0, error = 0, absolute = 0, squared = 0, i = 0;
  for (const point of observations) {
    const hour = (point.time - startTime) / 3600000;
    if (point.temperatureC === null || hour < 0 || hour > result.series.at(-1).hour) continue;
    while (i + 1 < result.series.length - 1 && result.series[i + 1].hour < hour) i++;
    const a = result.series[i], b = result.series[i + 1];
    const modeled = a.temperatures[zone] + (b.temperatures[zone] - a.temperatures[zone]) * (hour - a.hour) / (b.hour - a.hour);
    const residual = modeled - point.temperatureC;
    count++; error += residual; absolute += Math.abs(residual); squared += residual ** 2;
  }
  return count ? { count, bias: error / count, mae: absolute / count, rmse: Math.sqrt(squared / count) } : null;
}

export function fitPassiveTimeConstant(observations, startTime, endTime, initial, outdoor) {
  if (![startTime, endTime, initial, outdoor].every(Number.isFinite) || endTime <= startTime || Math.abs(initial - outdoor) < 1) {
    throw new Error("invalidFit");
  }
  const points = observations.filter(p => Number.isFinite(p.temperatureC) && p.time > startTime && p.time <= endTime);
  if (points.length < 3) throw new Error("invalidFit");
  let squaredTime = 0, timeLog = 0;
  for (const point of points) {
    const hour = (point.time - startTime) / 3600000;
    const ratio = (point.temperatureC - outdoor) / (initial - outdoor);
    if (ratio <= 0 || ratio >= 1) throw new Error("invalidFit");
    squaredTime += hour ** 2;
    timeLog += hour * Math.log(ratio);
  }
  const hours = -squaredTime / timeLog;
  const rmse = Math.sqrt(points.reduce((sum, p) =>
    sum + (outdoor + (initial - outdoor) * Math.exp(-(p.time - startTime) / 3600000 / hours) - p.temperatureC) ** 2, 0) / points.length);
  if (!Number.isFinite(hours) || hours <= 0 || !Number.isFinite(rmse)) throw new Error("invalidFit");
  return { hours, rmse, count: points.length };
}
