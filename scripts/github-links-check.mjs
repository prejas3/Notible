import assert from "node:assert/strict";
import { buildBugReportUrl, buildFeedbackUrl } from "../src/core/app/github-links.ts";

const issueUrl = "https://github.com/prejas3/Notible/issues/new";
const version = "0.98.0-rc.1+build";

for (const [platform, os] of [
  ["Win32", "Windows"],
  ["MacIntel", "macOS"],
  ["Linux x86_64", "Linux"],
  ["Unrecognized platform", "Unknown"],
]) {
  const url = new URL(buildBugReportUrl(version, platform));
  assert.equal(url.origin + url.pathname, issueUrl);
  assert.deepEqual([...url.searchParams], [["body", `App version: ${version}\nOS: ${os}\n\n`]]);
}

const feedback = new URL(buildFeedbackUrl());
assert.equal(feedback.origin + feedback.pathname, issueUrl);
assert.deepEqual([...feedback.searchParams], [["labels", "feedback"], ["title", "[Feedback] "]]);

console.log("GitHub links check passed");
