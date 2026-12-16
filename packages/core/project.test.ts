import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { parseProject, readProject } from "./project.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const fixture = {
  schemaVersion: 1,
  name: "Example",
  objects: { save: { kind: "role", role: "button", value: "Save" } },
  profiles: { qa: { baseUrl: "https://example.test/profile/" } }
};
test("normalizes a profile base and validates the object repository", () => {
  const project = parseProject(fixture, "qa");
  assert.equal(project.profile.baseUrl, "https://example.test/profile");
  assert.deepEqual(project.objects.save, { kind: "role", role: "button", value: "Save" });
  assert.equal(project.objects.constructor, undefined);
});
test("fails closed for invalid versions, missing profiles and unsupported locators", () => {
  assert.throws(() => parseProject({ ...fixture, schemaVersion: 2 }, "qa"), /schema version/);
  assert.throws(() => parseProject(fixture, "constructor"), /Unknown profile/);
  assert.throws(() => parseProject({ ...fixture, objects: { save: { kind: "anything", value: "Save" } } }, "qa"), /Unsupported locator/);
});
test("rejects inline credentials and invalid timeouts", () => {
  assert.throws(() => parseProject({ ...fixture, profiles: { qa: { baseUrl: "https://user:secret@example.test/" } } }, "qa"), /without credentials/);
  assert.throws(() => parseProject({ ...fixture, profiles: { qa: { baseUrl: "https://example.test", timeoutMs: -1 } } }, "qa"), /timeoutMs/);
});
test("loads a test project with a separate profile and shared object files", async () => {
  const filename = fileURLToPath(new URL("../../fixtures/profile/project.studio.json", import.meta.url));
  const project = await readProject(filename, "healthy");
  assert.equal(project.profile.baseUrl, "https://studio-fixture.test/healthy");
  assert.deepEqual(project.objects["profile/save"], { kind: "role", role: "button", value: "Save" });
  await assert.rejects(readProject(filename, "../healthy"), /profile name/);
});

test("loads reviewed locator alternatives and typed, read-only profile variables", () => {
  const project = parseProject({
    ...fixture,
    objects: { save: { ...fixture.objects.save, alternatives: [{ kind: "css", value: "button.save" }] } },
    profiles: { qa: { ...fixture.profiles.qa, runTimeoutMs: 5000, navigationTimeoutMs: 4200, variables: { count: 3, enabled: true, display: "Trial" } } }
  }, "qa");
  assert.deepEqual(project.objects.save.alternatives, [{ kind: "css", value: "button.save" }]);
  assert.equal(project.profile.runTimeoutMs, 5000);
  assert.equal(project.profile.navigationTimeoutMs, 4200);
  assert.throws(() => parseProject({ ...fixture, profiles: { qa: { ...project.profile, navigationTimeoutMs: 5001 } } }, "qa"), /navigationTimeoutMs/);
  assert.equal(project.profile.variables.count, 3);
  assert.equal(project.profile.variables.enabled, true);
  assert.ok(Object.isFrozen(project.profile.variables));
});

test("listener manifests accept ordered local TypeScript filenames and reject aliases or traversal", () => {
  const project = parseProject({ ...fixture, listeners: ["Setup.ts", "Cleanup.ts"] }, "qa");
  assert.deepEqual(project.listeners, ["Setup.ts", "Cleanup.ts"]);
  assert.ok(Object.isFrozen(project.listeners));
  for (const listeners of [["../Setup.ts"], ["Setup.ts", "setup.ts"], ["Setup.d.ts"], { setup: "Setup.ts" }]) {
    assert.throws(() => parseProject({ ...fixture, listeners }, "qa"), /unique TypeScript filenames/);
  }
});

test("rejects invalid alternatives, non-scalar variables and run deadlines shorter than a step", () => {
  assert.throws(() => parseProject({
    ...fixture, objects: { save: { ...fixture.objects.save, alternatives: [{ kind: "css", value: "" }] } }
  }, "qa"), /alternatives/);
  assert.throws(() => parseProject({
    ...fixture, profiles: { qa: { ...fixture.profiles.qa, variables: { display: [] } } }
  }, "qa"), /Invalid profile variable/);
  assert.throws(() => parseProject({
    ...fixture, profiles: { qa: { ...fixture.profiles.qa, runTimeoutMs: 500 } }
  }, "qa"), /runTimeoutMs/);
});
