import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 1. Validate manifest.json basic contract
const manifestPath = path.join(rootDir, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

assert.equal(manifest.schemaVersion, 1, "schemaVersion must be 1");
assert.match(
  manifest.id,
  /^[a-z0-9][a-z0-9.-]{1,62}$/,
  "manifest.id must be a valid reverse-DNS plugin ID"
);
assert.ok(Array.isArray(manifest.permissions), "manifest.permissions must be an array");
assert.ok(manifest.entry?.module, "manifest.entry.module is required");

// 2. Validate SKILL.md frontmatter for declared skills
for (const skill of manifest.contributes?.skills ?? []) {
  const skillPath = path.join(rootDir, skill.path);
  assert.ok(fs.existsSync(skillPath), `Missing skill file: ${skill.path}`);
  const content = fs.readFileSync(skillPath, "utf8");
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  assert.ok(fmMatch, `${skill.path} must start with YAML frontmatter`);
  assert.match(fmMatch[1], /^name:\s*\S+/m, `${skill.path} frontmatter missing name`);
  assert.match(
    fmMatch[1],
    /^description:\s*\S+/m,
    `${skill.path} frontmatter missing description`
  );
}

console.log(`[smoke] ${manifest.id}@${manifest.version} manifest & skills check passed.`);

/**
 * Tip: For full plugin runtime unit tests in TypeScript (Vitest / tsx),
 * import `createMockHostContext` from `@uoffice/plugin-sdk/testing`:
 *
 *   import { createMockHostContext } from "@uoffice/plugin-sdk/testing";
 *   import starterPlugin from "../src/index";
 *
 *   const host = createMockHostContext({ pluginId: "com.example.starter" });
 *   await starterPlugin.activate(host.ctx);
 *   const res = await host.invokeTool("add_item", { title: "完成周报" });
 *   assert.equal(res.success, true);
 *   const summary = await host.getActiveContextSummary();
 *   assert.ok(summary?.snippet?.includes("1 条"));
 *   host.disposeAll();
 */
