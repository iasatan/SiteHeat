import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { BASE_VERSION, APP_VERSION } from "../js/version.mjs";
import { createProject, validateProject } from "../js/core/project.mjs";
import { serializeProject, showApplicationVersion } from "../js/core/project-file.mjs";

function assertVersionConsumers(version, serialize, show) {
  const project = createProject("version-test");
  const before = structuredClone(project);
  const element = { textContent: "" };
  show(element);
  const exported = JSON.parse(serialize(project));
  assert.equal(element.textContent, `SiteHeat ${version}`);
  assert.equal(exported.applicationVersion, version);
  assert.deepEqual(validateProject(exported), []);
  assert.deepEqual(validateProject(project), []);
  assert.deepEqual(project, before);
  assert.equal(JSON.parse(serialize({ ...project, applicationVersion: "old" })).applicationVersion, version);
}

test("direct development uses one version for the UI and project exports", () => {
  assert.equal(APP_VERSION, `${BASE_VERSION}-dev`);
  assertVersionConsumers(APP_VERSION, serializeProject, showApplicationVersion);
});

test("the version display is in the header", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<header\b[^>]*>[\s\S]*id="application-version"[\s\S]*<\/header>/);
  assert.equal((html.match(/id="application-version"/g) ?? []).length, 1);
});

test("local and CI builds embed their version in both consumers and the offline shell", async () => {
  const temp = await mkdtemp(join(tmpdir(), "siteheat-version-"));
  try {
    for (const [name, number] of [["local", undefined], ["ci", "123"]]) {
      const output = join(temp, name);
      const env = { ...process.env };
      delete env.CI;
      delete env.SITEHEAT_BUILD_NUMBER;
      if (number) {
        env.CI = "true";
        env.SITEHEAT_BUILD_NUMBER = number;
      }
      execFileSync(process.execPath, ["scripts/build.mjs", output], { env });
      const expected = number ? `${BASE_VERSION.split(".").slice(0, 2).join(".")}.${number}` : `${BASE_VERSION}-dev`;
      const consumers = await import(pathToFileURL(join(output, "js/core/project-file.mjs")));
      assertVersionConsumers(expected, consumers.serializeProject, consumers.showApplicationVersion);
      const worker = await readFile(join(output, "service-worker.js"), "utf8");
      assert.ok(worker.includes(`siteheat-shell-v22-${expected}:`));
      assert.ok(worker.includes('"./js/version.mjs"'));
      assert.ok(worker.includes('"./js/core/project-file.mjs"'));
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("CI builds reject missing or malformed build numbers", () => {
  for (const number of [undefined, "", "0", "1.2", "-1", "abc"]) {
    const env = { ...process.env, CI: "true" };
    if (number === undefined) delete env.SITEHEAT_BUILD_NUMBER;
    else env.SITEHEAT_BUILD_NUMBER = number;
    const result = spawnSync(process.execPath, ["scripts/build.mjs"], { env, encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /SITEHEAT_BUILD_NUMBER/);
  }
});
