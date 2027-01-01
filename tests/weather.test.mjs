import test from "node:test";
import assert from "node:assert/strict";
import { downloadWeather } from "../js/physics/weather.mjs";
import { simulate } from "../js/physics/network.mjs";

const settings = { latitude: 47.5, longitude: 19, from: "2025-01-01", to: "2025-01-01" };
const first = Date.UTC(2025, 0, 1);
const response = () => ({
  utc_offset_seconds: 0, hourly_units: { temperature_2m: "°C" },
  hourly: { time: Array.from({ length: 24 }, (_, i) => first / 1000 + i * 3600),
    temperature_2m: Array.from({ length: 24 }, (_, i) => i - 5) },
});

test("requests UTC Celsius and normalizes exact hourly samples for simulation", async () => {
  const signal = new AbortController().signal;
  const rows = await downloadWeather(settings, signal, async (url, options) => {
    assert.equal(url.hostname, "archive-api.open-meteo.com");
    assert.equal(url.searchParams.get("timezone"), "GMT");
    assert.equal(url.searchParams.get("temperature_unit"), "celsius");
    assert.equal(options.credentials, "omit");
    assert.equal(options.signal, signal);
    return { ok: true, json: async () => response() };
  });
  assert.equal(rows.length, 24);
  assert.deepEqual(rows.at(-1), { time: first + 23 * 3600000, temperatureC: 18 });
});

test("rejects invalid dates before making a request and rejects missing or shifted readings", async () => {
  await assert.rejects(downloadWeather({ ...settings, from: "2025-02-30" }, undefined, () => assert.fail()), /weatherRange/);
  for (const issue of ["missing", "shifted"]) {
    const payload = response();
    if (issue === "missing") payload.hourly.temperature_2m[2] = null;
    else payload.hourly.time[2] += 3600;
    await assert.rejects(downloadWeather(settings, undefined, async () => ({ ok: true, json: async () => payload })), /weatherIncomplete/);
  }
});

test("normalizes opt-in instantaneous irradiance and rejects a missing sample", async () => {
  const direct = "direct_normal_irradiance_instant", diffuse = "diffuse_radiation_instant";
  const payload = response();
  for (const key of [direct, diffuse]) {
    payload.hourly_units[key] = "W/m²";
    payload.hourly[key] = Array(24).fill(key === direct ? 225 : 100);
  }
  const request = async url => {
    assert.equal(url.searchParams.get("hourly"), `temperature_2m,${direct},${diffuse}`);
    return { ok: true, json: async () => payload };
  };
  const inputs = { ...settings, radiation: true };
  const rows = await downloadWeather(inputs, undefined, request);
  assert.deepEqual(rows[0], { time: first, temperatureC: -5, direct: 225, diffuse: 100 });
  payload.hourly[diffuse][12] = null;
  await assert.rejects(downloadWeather(inputs, undefined, request), /weatherIncomplete/);
});

test("hourly weather boundaries do not introduce roundoff-sized simulation steps", () => {
  const weather = Array.from({ length: 24 }, (_, hour) => ({ hour, temperatureC: -5 }));
  const { series } = simulate({
    hours: 24, stepMinutes: 10, offHours: 6, outdoor: 0, weather, links: [],
    zones: [{ capacity: 3500, loss: 100, initial: 20, target: 20, coolTarget: 25, heat: 4500, cool: 0, gains: 0, cop: 2.5 }],
  });
  assert.equal(series.length, 145);
  assert.equal(series.at(-1).hour, 24);
});
