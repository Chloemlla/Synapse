const { generateKeyPairSync } = require("node:crypto");
const express = require("express");
const request = require("supertest");
const { readBilibiliExtensionDeployEnv } = require("../../scripts/deploy-bilibili-extension-env");
const { globalCors } = require("../middleware/corsMiddleware");
const { extensionOriginFromPublicKey } = require("../services/bilibiliExtensionBundle");

const { publicKey: der } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "der" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const publicKey = der.toString("base64");
const clientId = "syn_client_example";
const fromFile = (config) => jest.fn().mockResolvedValue({ code: 0, stdout: JSON.stringify(config) });

it("restores the installed extension's token exchange permission from host config", async () => {
  const baseUrl = "https://app.example.com";
  const exec = fromFile({ publicKey, clientId, baseUrl });
  const restored = await readBilibiliExtensionDeployEnv(exec, "synapse");
  expect(exec).toHaveBeenCalledWith(expect.stringContaining("/srv/synapse/bilibili-extension.json"));
  expect(Object.fromEntries(restored)).toEqual({
    BILIBILI_EXTENSION_PUBLIC_KEY: publicKey,
    BILIBILI_EXTENSION_CLIENT_ID: clientId,
    BILIBILI_EXTENSION_BASE_URL: baseUrl,
  });

  const app = express();
  app.use(globalCors);
  app.post("/api/oauth/token", (_req, res) => res.status(204).end());
  const origin = extensionOriginFromPublicKey(publicKey);
  const exchange = () => request(app).post("/api/oauth/token").set("Origin", origin);
  const previous = process.env.BILIBILI_EXTENSION_PUBLIC_KEY;
  try {
    delete process.env.BILIBILI_EXTENSION_PUBLIC_KEY;
    await exchange().expect(500);

    process.env.BILIBILI_EXTENSION_PUBLIC_KEY = restored.get("BILIBILI_EXTENSION_PUBLIC_KEY");
    await request(app).options("/api/oauth/token")
      .set("Origin", origin).set("Access-Control-Request-Method", "POST")
      .expect(200).expect("Access-Control-Allow-Origin", origin);
    await exchange().expect(204).expect("Access-Control-Allow-Origin", origin);
    await request(app).post("/api/oauth/token")
      .set("Origin", "chrome-extension://abcdefghijklmnopabcdefghijklmnop").expect(500);
  } finally {
    if (previous === undefined) delete process.env.BILIBILI_EXTENSION_PUBLIC_KEY;
    else process.env.BILIBILI_EXTENSION_PUBLIC_KEY = previous;
  }
});

it("supports falling back to BASE_URL and leaves deployments without a host file alone", async () => {
  const env = await readBilibiliExtensionDeployEnv(fromFile({ publicKey, clientId }), "synapse");
  expect(env.get("BILIBILI_EXTENSION_BASE_URL")).toBe("");
  const missing = jest.fn().mockResolvedValue({ code: 3, stdout: "" });
  await expect(readBilibiliExtensionDeployEnv(missing, "synapse")).resolves.toEqual(new Map());
});

it("fails on unreadable or invalid host settings rather than replacing the running container with bad config", async () => {
  const unreadable = jest.fn().mockResolvedValue({ code: 1, stdout: "" });
  await expect(readBilibiliExtensionDeployEnv(unreadable, "synapse")).rejects.toThrow(/无法读取/);
  await expect(readBilibiliExtensionDeployEnv(fromFile({ publicKey: "A".repeat(120), clientId }), "synapse"))
    .rejects.toThrow(/SPKI/);
  await expect(readBilibiliExtensionDeployEnv(fromFile({ publicKey, clientId, baseUrl: "file:///tmp" }), "synapse"))
    .rejects.toThrow(/HTTP/);
  await expect(readBilibiliExtensionDeployEnv(fromFile({ publicKey, clientId, extra: true }), "synapse"))
    .rejects.toThrow(/只接受/);
});
