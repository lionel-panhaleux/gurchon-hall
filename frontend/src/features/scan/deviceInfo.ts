import { browserVersion } from "../auth/deviceLabel";
import type { DeviceInfo } from "../../offline/vtes";

interface UserAgentData {
  getHighEntropyValues(hints: string[]): Promise<{ model?: string }>;
}

/** Android réduit : Chrome remplace le modèle par « K » dans l'en-tête. */
const ANDROID_MODEL = /\bAndroid [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?\)/;

/**
 * Le modèle du téléphone, s'il se laisse lire. Chromium le donne sur demande ;
 * Safari dit seulement « iPhone » ou « iPad ».
 */
async function deviceModel(nav: Navigator & { userAgentData?: UserAgentData }): Promise<string | null> {
  const hints = await nav.userAgentData?.getHighEntropyValues(["model"]).catch(() => null);
  if (hints?.model) return hints.model;
  const apple = /\b(iPhone|iPad)\b/.exec(nav.userAgent)?.[1];
  const android = ANDROID_MODEL.exec(nav.userAgent)?.[1];
  return apple ?? (android && android !== "K" ? android : null);
}

export async function deviceInfo(nav: Navigator = navigator): Promise<DeviceInfo> {
  return {
    device: (await deviceModel(nav))?.slice(0, 80) ?? null,
    browser: browserVersion(nav.userAgent),
  };
}
