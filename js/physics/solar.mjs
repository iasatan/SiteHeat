const RAD = Math.PI / 180;

export function solarGain({ time, latitude, longitude, azimuth, direct, diffuse, area, shgc, shading }) {
  if (![time, latitude, longitude, azimuth, direct, diffuse, area, shgc, shading].every(Number.isFinite) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || direct < 0 || diffuse < 0 || area < 0 ||
      shgc < 0 || shgc > 1 || shading < 0 || shading > 1 || !Number.isFinite(new Date(time).getTime())) {
    throw new Error("invalidSolar");
  }
  const date = new Date(time);
  const day = (time - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000;
  const gamma = 2 * Math.PI / 365.2425 * (day - 0.5);
  const eot = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma) -
    0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
  const dec = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
  const ha = ((day % 1 * 1440 + 4 * longitude + eot) / 4 - 180) * RAD;
  const lat = latitude * RAD;
  const east = -Math.cos(dec) * Math.sin(ha);
  const north = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(ha);
  const up = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha);
  const facing = east * Math.sin(azimuth * RAD) + north * Math.cos(azimuth * RAD);
  const watts = up > 0 ? area * shgc * shading * (direct * Math.max(0, facing) + diffuse * 0.5) : 0;
  if (!Number.isFinite(watts)) throw new Error("invalidSolar");
  return { watts, elevation: Math.asin(Math.max(-1, Math.min(1, up))) / RAD };
}
