export const GITHUB_REPOSITORY_URL = "https://github.com/prejas3/Notible";

const NEW_ISSUE_URL = `${GITHUB_REPOSITORY_URL}/issues/new`;

export function buildBugReportUrl(version: string, platform: string): string {
  const os = /^win/iu.test(platform) ? "Windows"
    : /^mac/iu.test(platform) ? "macOS"
    : /^linux/iu.test(platform) ? "Linux"
    : "Unknown";
  const url = new URL(NEW_ISSUE_URL);
  url.searchParams.set("body", `App version: ${version}\nOS: ${os}\n\n`);
  return url.href;
}

export function buildFeedbackUrl(): string {
  const url = new URL(NEW_ISSUE_URL);
  url.searchParams.set("labels", "feedback");
  url.searchParams.set("title", "[Feedback] ");
  return url.href;
}
