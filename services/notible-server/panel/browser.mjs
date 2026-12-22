import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdirSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { start } from "../src/server.ts";
import { defaults } from "../src/config.ts";
import { Accounts } from "../src/accounts.ts";
import { otp } from "../src/password.ts";
import jsQR from "jsqr";

const { chromium } = createRequire(import.meta.url)("playwright-core");
const base = mkdtempSync(join(tmpdir(), "notible-admin-"));
const shots = mkdtempSync(join(tmpdir(), "notible-pages-"));
console.log("Screenshots", shots);
let server, browser, setup;
const log = console.log;
try {
  console.log = (value) => {
    if (JSON.parse(value).event === "setup_code")
      setup = JSON.parse(value).code;
  };
  mkdirSync(join(base, "backup"));
  server = await start(
    {
      ...defaults,
      name: "Studio",
      data: join(base, "db"),
      backupDir: join(base, "backup"),
      adminPort: 0,
      port: 0,
      locked: {},
      backupTime: "off",
      mdns: false,
    },
    undefined,
    {},
  );
  console.log = log;
  const url = "https://127.0.0.1:" + server.adminPort;
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  const page = await browser.newPage({
    ignoreHTTPSErrors: true,
    viewport: { width: 1024, height: 820 },
  });
  const cdp = await page.context().newCDPSession(page);
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("401"))
      console.error(m.text().slice(0, 200));
  });
  page.setDefaultTimeout(7500);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => button(name).first().click();
  const fill = (name, v) => page.getByLabel(name, { exact: true }).fill(v);
  const nav = async (name) => {
    await page.locator("nav").getByRole("link", { name, exact: true }).click();
    await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
    await page
      .getByText("Loading…", { exact: true })
      .waitFor({ state: "detached" });
    await page.evaluate(() => window.scrollTo(0, 0));
  };
  async function check(name) {
    assert.equal(await page.locator("h1").count(), 1, name);
    assert.equal(
      await page
        .locator("select,textarea,input[type=number],input[type=date]")
        .count(),
      0,
    );
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    for (const node of nodes)
      if (
        ["button", "link", "switch", "textbox", "combobox"].includes(
          node.role.value,
        ) &&
        !node.ignored
      )
        assert(node.name?.value, name + " unnamed " + node.role.value);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      name + " overflow",
    );
    assert.equal(
      await page.locator('[role="alert"]').first().innerText(),
      "",
      name,
    );
  }
  async function capture(name) {
    if (process.env.PANEL_NO_SCREENSHOTS) return check(name);
    for (const mode of ["Paper", "Night"]) {
      if (
        !(await page.evaluate(
          (m) =>
            document.documentElement.classList.contains("core-night") ===
            (m === "Night"),
          mode,
        ))
      )
        await click("Use " + mode);
      for (const width of [1024, 1920]) {
        await page.setViewportSize({
          width,
          height: width === 1024 ? 820 : 1080,
        });
        await check(name);
        await page.screenshot({
          path: join(shots, name + "-" + mode + "-" + width + ".png"),
          fullPage: true,
          animations: "disabled",
        });
      }
    }
    console.log("PASS", name);
  }
  const password = "temporary-test-owner";
  await page.goto(url);
  await button("Create owner").waitFor();
  await capture("Setup");
  await fill("Setup code", setup);
  await fill("Username", "owner");
  await fill("Password (12 characters minimum)", password);
  await click("Create owner");
  await page.getByRole("heading", { name: "Recovery codes", exact: true }).waitFor();
  await click("Done");
  await capture("Login");
  await fill("Username", "owner");
  await fill("Password", password);
  await click("Sign in");
  await page.getByText("Server online").waitFor();
  await page.getByText("0 of 6 complete").waitFor();
  await click("Enable 2FA");
  const prompt = page.getByRole("dialog");
  const qr = prompt.getByRole("img", { name: "Authenticator QR code" });
  await qr.waitFor();
  const pixels = await qr.evaluate((canvas) => {
    const { width, height } = canvas;
    return { width, height, data: Array.from(canvas.getContext("2d").getImageData(0, 0, width, height).data) };
  });
  const decoded = jsQR(Uint8ClampedArray.from(pixels.data), pixels.width, pixels.height);
  assert(decoded?.data.startsWith("otpauth://totp/"), "Expected a scannable TOTP URI");
  const manual = await prompt.locator(".auth-key").innerText();
  assert(new URL(decoded.data).searchParams.get("secret") === manual, "QR and setup key differ");
  await click("Cancel");
  await button("Enable 2FA").waitFor();
  await capture("First-run");
  await click("I saved the codes");
  await page.getByText("1 of 6 complete").waitFor();
  await nav("Exposure");
  await click("LAN + Tailscale Serve");
  await page.getByText("Selected · LAN + Tailscale Serve").waitFor();
  await nav("Status");
  await page.getByText("2 of 6 complete").waitFor();
  await nav("Users");
  await click("Add user");
  await fill("Username", "alice");
  await fill("Password (12+ characters)", password);
  await click("Confirm");
  await click("Done");
  const a = new Accounts(server.store),
    owner = a.users().find((u) => u.owner),
    vault = a.vaults(owner.id)[0];
  const desktop = await a.pair(a.issuePair(owner.id, vault).code, "Desktop", "127.0.0.1");
  await a.pair(a.issuePair(owner.id, vault).code, "Laptop", "127.0.0.1");
  const put=async(size,revision)=>{
    const response=await page.request.put("https://127.0.0.1:"+server.port+"/v1/vaults/"+vault+"/blobs/device-"+desktop.device+".json",{
      headers:{Authorization:"Bearer "+desktop.token,"User-Agent":"Notible/1.3.0",...(revision?{"If-Match":revision}:{"If-None-Match":"*"})},
      data:Buffer.alloc(size)
    });
    assert.equal(response.status(),200);
    return response.json();
  };
  const first=await put(256*1024);
  await put(512*1024,first.revision);
  await nav("Devices");
  await click("Rename");
  await fill("Device name", "Studio desktop");
  await click("Confirm");
  await page.getByText("Studio desktop").waitFor();
  await nav("Pairing");
  assert.ok(await page.getByText("Settings → Sync → Own server → Add a device", { exact: true }).isVisible());
  await click("Create pairing code");
  await page.getByRole("dialog").locator(".nb-control-trigger").click();
  await page.getByRole("option").first().waitFor();
  await page.keyboard.press("Enter");
  await click("Generate code");
  await page.locator("pre.pair").waitFor();
  await click("Done");
  await nav("Tokens");
  await click("Create token");
  const dialog = page.getByRole("dialog");
  for (const [i, opt] of [
    [0, "server:read"],
    [1, "30 days"],
  ]) {
    await dialog.locator(".nb-control-trigger").nth(i).click();
    await page.getByRole("option", { name: opt, exact: true }).click();
  }
  await dialog.getByRole("button", { name: "Create token" }).click();
  await click("Done");
  assert(!(await page.locator("body").innerText()).includes("nts_a_"));
  await nav("Storage");
  await click("Restore revision");
  await click("Confirm");
  await dialog.waitFor({ state: "detached" });
  await nav("Backups");
  await click("Back up now");
  await click("Verify");
  await page.getByText(/^Verified /).waitFor();
  await click("Test restore");
  await page.getByText("Test restore passed.").waitFor();
  await nav("Status");
  await page.getByText("5 of 6 complete").waitFor();
  assert.equal(await page.locator(".step").count(), 1);
  await nav("Exposure");
  await click("Check listener");
  await page.getByText(/^Sync listener running/).waitFor();
  await nav("Settings");
  await fill("name", "Studio backup");
  await click("Save settings");
  await click("Confirm");
  await dialog.waitFor({ state: "detached" });
  assert(a.events().some((e) => e.event === "setting.saved"));
  await nav("Logs");
  await click("Audit");
  await fill("Filter entries", "setting.saved");
  await page.getByText("setting.saved", { exact: true }).waitFor();
  await nav("Security");
  await click("Enable 2FA");
  await click("Cancel");
  await nav("Updates");
  await page.getByText("Installed version", { exact: true }).waitFor();
  await nav("Help");
  await page.getByText("Connection guides").waitFor();
  for (const name of [
    "Status",
    "Users",
    "Devices",
    "Pairing",
    "Tokens",
    "Security",
    "Storage",
    "Backups",
    "Exposure",
    "Settings",
    "Logs",
    "Updates",
    "Help",
  ]) {
    await nav(name);
    await capture(name);
  }
  await nav("Tokens");
  await click("Revoke");
  await click("Confirm");
  await dialog.waitFor({ state: "detached" });
  await nav("Devices");
  await click("Revoke");
  await click("Confirm");
  await dialog.waitFor({ state: "detached" });
  await nav("Security");
  const enrollment = page.waitForResponse(r => r.url().endsWith("/totp/start"));
  await click("Enable 2FA");
  const generator = otp((await (await enrollment).json()).secret);
  await dialog.getByText(/immediately invalidates all previous recovery codes/).waitFor();
  const timestamp = Date.now();
  await fill("Six-digit code", generator.generate({ timestamp }));
  await click("Confirm");
  await dialog.getByRole("heading", { name: "Replacement recovery codes" }).waitFor();
  await dialog.getByText(/previous codes no longer work/).waitFor();
  await dialog.getByText(/securely dispose of every old copy/).waitFor();
  await click("Done");
  await fill("Username", "owner");
  await fill("Password", password);
  await fill("Authenticator code (if enabled)", generator.generate({ timestamp: timestamp + 30000 }));
  await click("Sign in");
  await nav("Status");
  await page.getByText("5 of 6 complete").waitFor();
  await click("I saved the codes");
  await page.getByText("Setup progress saved.").waitFor();
  await page.getByText("Finish setup").waitFor({ state: "detached" });
  await page.reload();
  await page.getByText("Server online").waitFor();
  assert.equal(await page.locator(".step").count(), 0);
  assert.equal(await button("Enable 2FA").count(), 0);
  await capture("Complete");
  await click("Sign out");
  await button("Sign in").waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS owner workflows and accessible control names");
} finally {
  console.log = log;
  await browser?.close();
  await server?.stop();
  rmSync(base, { recursive: true, force: true });
}
