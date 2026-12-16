import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import type { AppVariables } from "../src/auth/guards";
import { createDatabase } from "../src/db/client";
import { users, voiceSettings } from "../src/db/schema";
import { createModelConnectionStore } from "../src/models/connections";
import type { VoiceConfig } from "../src/voice/config";
import { createVoiceRoutes } from "../src/voice/routes";
import {
  createVoiceSettings,
  DEFAULT_VOICE_MODEL,
  VOICE_MODELS,
  VoiceSettingsError,
} from "../src/voice/settings";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

const KEY = Buffer.alloc(32, 9).toString("base64");
const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const connections = createModelConnectionStore(database, KEY);
const created: string[] = [];

async function person() {
  const id = `voice-${randomUUID()}`;
  await database.insert(users).values({ id, email: `${id}@example.com` });
  created.push(id);
  return id;
}

const openai = (apiKey: string | undefined = "sk-connection-secret") => ({
  providerId: "openai",
  label: "Office key",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-5-mini",
  ...(apiKey ? { apiKey } : {}),
});

function settings(environment?: VoiceConfig) {
  return createVoiceSettings(database, {
    encryptionKey: KEY,
    connections,
    ...(environment ? { environment } : {}),
  });
}

afterEach(async () => {
  await database.delete(voiceSettings);
  for (const id of created.splice(0)) {
    await database.delete(users).where(eq(users.id, id));
  }
});
afterAll(async () => {
  await database.$client.close();
});

describe("live voice settings (v0.1.72)", () => {
  test("off by default, with the small realtime model chosen", async () => {
    const admin = await person();
    const service = settings();
    expect(await service.view(admin)).toMatchObject({
      enabled: false,
      model: DEFAULT_VOICE_MODEL,
      models: [...VOICE_MODELS],
      keySource: null,
      connectionId: null,
      hasOwnKey: false,
      managedByDeployment: false,
      ready: false,
    });
    expect(DEFAULT_VOICE_MODEL).toBe("gpt-realtime-2.1-mini");
    expect(VOICE_MODELS).toEqual([
      "gpt-realtime-2.1-mini",
      "gpt-realtime-2.1",
      "gpt-realtime",
    ]);
    expect(await service.config()).toBeUndefined();
    expect(await service.provider()).toBeUndefined();
  });

  test("switched on with the key of an existing model connection", async () => {
    const admin = await person();
    const made = await connections.create(admin, openai());
    const service = settings();
    const view = await service.update(admin, {
      enabled: true,
      connectionId: made.id,
      model: "gpt-realtime-2.1",
    });
    expect(view).toMatchObject({
      enabled: true,
      model: "gpt-realtime-2.1",
      keySource: "connection",
      connectionId: made.id,
      connectionLabel: "Office key",
      ready: true,
    });
    expect(await service.config()).toEqual({
      provider: "openai-realtime",
      model: "gpt-realtime-2.1",
      apiKey: "sk-connection-secret",
      voice: "marin",
    });
    expect((await service.provider())?.transport).toBe("webrtc");
    // The connection removed: voice stops, nothing throws.
    await connections.remove(admin, made.id);
    expect(await service.config()).toBeUndefined();
    expect((await service.view(admin)).ready).toBe(false);
  });

  test("only the administrator's own connection to the speech provider, with a key", async () => {
    const admin = await person();
    const other = await person();
    const service = settings();
    const theirs = await connections.create(other, openai());
    await expect(
      service.update(admin, { enabled: true, connectionId: theirs.id }),
    ).rejects.toBeInstanceOf(VoiceSettingsError);
    const claude = await connections.create(admin, {
      providerId: "anthropic",
      label: "Claude",
      baseUrl: "https://api.anthropic.com",
      model: "claude-haiku-4-5-20251001",
      apiKey: "sk-ant-secret",
    });
    await expect(
      service.update(admin, { enabled: true, connectionId: claude.id }),
    ).rejects.toBeInstanceOf(VoiceSettingsError);
    await expect(
      service.update(admin, { enabled: true }),
    ).rejects.toBeInstanceOf(VoiceSettingsError);
    await expect(
      service.update(admin, { model: "gpt-4o" }),
    ).rejects.toBeInstanceOf(VoiceSettingsError);
    expect(await service.config()).toBeUndefined();
  });

  test("a key entered here is stored sealed and used", async () => {
    const admin = await person();
    const service = settings();
    const view = await service.update(admin, {
      enabled: true,
      apiKey: "  sk-own-voice-secret  ",
    });
    expect(view).toMatchObject({
      enabled: true,
      keySource: "own",
      hasOwnKey: true,
      connectionId: null,
    });
    const [row] = await database.select().from(voiceSettings);
    expect(row?.sealedKey).toBeTruthy();
    expect(row?.sealedKey).not.toContain("sk-own-voice-secret");
    expect((await service.config())?.apiKey).toBe("sk-own-voice-secret");
    // Choosing a connection afterwards drops the entered key.
    const made = await connections.create(admin, openai());
    await service.update(admin, { connectionId: made.id });
    const [after] = await database.select().from(voiceSettings);
    expect(after?.sealedKey).toBeNull();
    expect((await service.config())?.apiKey).toBe("sk-connection-secret");
    // Switched off: no voice, the choice kept.
    const off = await service.update(admin, { enabled: false });
    expect(off).toMatchObject({ enabled: false, connectionId: made.id });
    expect(await service.config()).toBeUndefined();
  });

  test("the deployment's VOICE_* variables still win (hosted deployments)", async () => {
    const admin = await person();
    const environment: VoiceConfig = {
      provider: "xai-realtime",
      model: "grok-voice",
      apiKey: "env-secret",
      voice: "ara",
    };
    const service = settings(environment);
    expect(await service.config()).toEqual(environment);
    expect(await service.view(admin)).toMatchObject({
      managedByDeployment: true,
      ready: true,
    });
    await service.update(admin, { enabled: true, apiKey: "sk-own" });
    expect(await service.config()).toEqual(environment);
  });
});

describe("live voice settings over HTTP", () => {
  const as =
    (
      id: string,
      role: "admin" | "user",
    ): MiddlewareHandler<{
      Variables: AppVariables;
    }> =>
    async (context, next) => {
      context.set("actor", { id, email: `${id}@example.com`, role });
      await next();
    };
  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  test("administrators only; the key is never sent back to the browser", async () => {
    const admin = await person();
    const service = settings();
    const routes = createVoiceRoutes(
      as(admin, "admin"),
      () => service.provider(),
      undefined,
      undefined,
      undefined,
      service,
    );
    const staff = createVoiceRoutes(
      as(admin, "user"),
      () => service.provider(),
      undefined,
      undefined,
      undefined,
      service,
    );
    expect((await staff.request("/settings")).status).toBe(403);
    expect(
      (await staff.request("/settings", json("PUT", { enabled: true }))).status,
    ).toBe(403);

    const saved = await routes.request(
      "/settings",
      json("PUT", { enabled: true, apiKey: "sk-own-voice-secret" }),
    );
    expect(saved.status).toBe(200);
    const savedText = await saved.text();
    expect(savedText).not.toContain("sk-own-voice-secret");
    expect(JSON.parse(savedText)).toMatchObject({
      enabled: true,
      hasOwnKey: true,
    });
    const made = await connections.create(admin, openai());
    await routes.request("/settings", json("PUT", { connectionId: made.id }));
    const read = await routes.request("/settings");
    expect(read.headers.get("cache-control")).toBe("no-store");
    const readText = await read.text();
    expect(readText).not.toContain("sk-connection-secret");
    expect(readText).not.toContain("sk-own-voice-secret");
    expect(JSON.parse(readText)).toMatchObject({
      keySource: "connection",
      connectionId: made.id,
    });

    const refused = await routes.request(
      "/settings",
      json("PUT", { model: "not-a-model" }),
    );
    expect(refused.status).toBe(400);
    expect(await refused.text()).not.toContain("sk-");
  });
});
