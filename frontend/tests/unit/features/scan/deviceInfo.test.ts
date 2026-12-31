import { expect, it } from "vitest";
import { deviceInfo } from "../../../../src/features/scan/deviceInfo";

const info = (userAgent: string, getHighEntropyValues?: () => Promise<{ model?: string }>) =>
  deviceInfo({ userAgent, ...(getHighEntropyValues && { userAgentData: { getHighEntropyValues } }) } as never);

it("prend le modèle que Chromium donne sur demande", async () => {
  const android = "Mozilla/5.0 (Linux; Android 10; K) Chrome/143.0.0.0 Mobile Safari/537.36";
  expect(await info(android, async () => ({ model: "Pixel 8" }))).toEqual({ device: "Pixel 8", browser: "Chrome 143" });
  // Refusé ou vide : « K » est ce que Chrome écrit à la place du modèle.
  expect(await info(android, () => Promise.reject(new Error("non")))).toMatchObject({ device: null });
  expect(await info(android, async () => ({ model: "" }))).toMatchObject({ device: null });
});

it("sinon le lit dans l'en-tête, s'il y est", async () => {
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) Version/18.2 Mobile/15E148 Safari/604.1";
  expect(await info(iphone)).toEqual({ device: "iPhone", browser: "Safari 18" });
  expect(await info("Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A) Chrome/120.0")).toMatchObject({ device: "SM-S918B" });
  expect(await info("testclient")).toEqual({ device: null, browser: null });
});
