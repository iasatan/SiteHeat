import { APP_VERSION } from "../version.mjs";

export function showApplicationVersion(element) {
  element.textContent = `SiteHeat ${APP_VERSION}`;
}

export function serializeProject(project) {
  return `${JSON.stringify({ ...project, applicationVersion: APP_VERSION }, null, 2)}\n`;
}
