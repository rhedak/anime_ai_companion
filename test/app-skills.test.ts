import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAppSkills } from "../src/app-skills.ts";

test("every shipped skill has a name, a description and a body short enough for a small model", () => {
  const skills = loadAppSkills();
  assert.ok(skills.some((s) => s.name === "grok-image"));
  for (const s of skills) {
    assert.ok(s.description.length > 20 && s.description.length < 200, s.name);
    assert.ok(s.body.length > 200 && s.body.length < 4000, `${s.name} is ${s.body.length} characters`);
  }
  assert.deepEqual(loadAppSkills("/no/such/folder"), []);
});
