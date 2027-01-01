#!/usr/bin/env node
/**
 * Helper script to register Cap dashboard panels for Synapse.
 *
 * Defaults to dry-run. Pass `--apply` with `CAP_BOT_API_KEY` and `CAP_SITE_KEY` (or Mongo env) to create panels.
 * Save the returned panel secret into runtimeConfig `CAP_ACCOUNT_PROTECTION.panelSecret`.
 */
const axios = require("axios");

const APPLY = process.argv.includes("--apply");

async function main() {
  const apiEndpoint = String(process.env.CAP_API_ENDPOINT || "https://cap.chloemlla.com").trim().replace(/\/+$/, "");
  const siteKey = String(process.env.CAP_SITE_KEY || "").trim();
  const appBaseUrl = String(process.env.APP_BASE_URL || process.env.FRONTEND_URL || "https://chloemlla.com").trim().replace(/\/+$/, "");
  const botApiKey = String(process.env.CAP_BOT_API_KEY || "").trim();

  if (!siteKey) {
    throw new Error("Missing CAP_SITE_KEY");
  }

  const panels = [
    {
      name: "Tickets",
      url: `${appBaseUrl}/api/cap-panels/tickets`,
      places: ["user", "review"],
    },
    {
      name: "Short URLs",
      url: `${appBaseUrl}/api/cap-panels/short-urls`,
      places: ["user", "review"],
    },
  ];

  if (!APPLY) {
    console.log("[DRY-RUN] Would register panels:", JSON.stringify({ apiEndpoint, siteKey, panels }, null, 2));
    return;
  }

  if (!botApiKey) {
    throw new Error("Missing CAP_BOT_API_KEY");
  }

  for (const panel of panels) {
    const res = await axios.post(
      `${apiEndpoint}/server/keys/${encodeURIComponent(siteKey)}/panels`,
      panel,
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bot ${botApiKey}`,
        },
        timeout: 15000,
      },
    );
    console.log(`Registered panel "${panel.name}":`, JSON.stringify(res.data));
  }
}

main().catch((err) => {
  console.error(err.response?.data || err.message || err);
  process.exit(1);
});
