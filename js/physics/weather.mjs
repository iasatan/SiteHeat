const DAY = 86400000;
const HOUR = 3600000;
const DIRECT = "direct_normal_irradiance_instant";
const DIFFUSE = "diffuse_radiation_instant";

function dateOnly(value) {
  const time = Date.parse(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(time) &&
    new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
}

export async function downloadWeather({ latitude, longitude, from, to, radiation = false }, signal, request = fetch) {
  const first = dateOnly(from);
  const last = dateOnly(to);
  const count = ((last - first) / DAY + 1) * 24;
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      !Number.isInteger(count) || count < 24 || count > 366 * 24) throw new Error("weatherRange");

  const url = new URL("https://archive-api.open-meteo.com/v1/archive");
  url.search = new URLSearchParams({
    latitude, longitude, start_date: from, end_date: to,
    hourly: radiation ? `temperature_2m,${DIRECT},${DIFFUSE}` : "temperature_2m",
    timezone: "GMT", timeformat: "unixtime", temperature_unit: "celsius",
  });
  const response = await request(url, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
  if (!response.ok) throw new Error("weatherUnavailable");
  const payload = await response.json();
  const times = payload?.hourly?.time;
  const temperatures = payload?.hourly?.temperature_2m;
  if (payload?.hourly_units?.temperature_2m !== "°C" || payload.utc_offset_seconds !== 0 ||
      !Array.isArray(times) || !Array.isArray(temperatures) || times.length !== count || temperatures.length !== count ||
      times.some((time, i) => time !== (first + i * HOUR) / 1000 || !Number.isFinite(temperatures[i]))) {
    throw new Error("weatherIncomplete");
  }
  if (radiation && [DIRECT, DIFFUSE].some(key => {
    const values = payload.hourly[key];
    return payload.hourly_units[key] !== "W/m²" || !Array.isArray(values) ||
      values.length !== count || values.some(value => !Number.isFinite(value) || value < 0);
  })) throw new Error("weatherIncomplete");
  return times.map((time, i) => ({
    time: time * 1000, temperatureC: temperatures[i],
    ...(radiation ? { direct: payload.hourly[DIRECT][i], diffuse: payload.hourly[DIFFUSE][i] } : {}),
  }));
}
