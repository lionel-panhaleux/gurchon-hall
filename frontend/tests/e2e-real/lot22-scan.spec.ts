import {
  CARDS,
  cardId,
  expectCatalogDownloaded,
  expectSynced,
  goToStock,
  openApp,
  waitForServiceWorkerControl,
  type StockLine,
} from "./support/app";
import { expect, test } from "./support/backend";
import { expectNoHorizontalOverflow } from "./support/overflow";
import { DRAWN, drawnPhoto, fakeCamera, showCard } from "./support/scan";

/**
 * Lot 22 (bêta) : le scan de bout en bout, avec le vrai moteur de lecture dans son
 * worker et les vrais fichiers servis par l'application. Les cartes sont dessinées :
 * ces tests disent que la chaîne fonctionne, pas combien de vraies photos elle lit
 * juste (c'est le banc de `card-scan/` qui le mesure).
 */

/** Le premier chargement compile le moteur : plus long qu'une attente ordinaire. */
const READING = { timeout: 60_000 };

test("photos lues, l'une validée, l'autre corrigée hors ligne : la collection reçoit les deux, les photos disparaissent", async ({
  page,
  context,
  api,
}) => {
  await openApp(page);
  await expectCatalogDownloaded(page);
  await waitForServiceWorkerControl(page);
  await goToStock(page);
  await page.getByTestId("scans-link").click();
  await expect(page.getByTestId("scans-empty")).toBeVisible();

  const items = page.getByTestId("scan-item");
  await page.getByTestId("scan-import").setInputFiles(await drawnPhoto(page, DRAWN.operation));
  await expect(items).toHaveAttribute("data-status", "read", READING);
  await expect(items.getByTestId("scan-name")).toHaveText(CARDS.operation419);
  await expect(items.getByTestId("scan-photo")).toBeVisible();
  await items.getByTestId("scan-confirm").click();
  await expect(page.getByTestId("scans-empty")).toBeVisible();
  await expectSynced(page);

  // Rechargé sans réseau : le moteur vient du cache du service worker.
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId("scans-view")).toBeVisible();
  await page.getByTestId("scan-import").setInputFiles(await drawnPhoto(page, DRAWN.aura));
  await expect(items).toHaveAttribute("data-status", "read", READING);
  await expect(items.getByTestId("scan-name")).toHaveText(CARDS.aura);
  await items.getByTestId("scan-correct").click();
  const sheet = page.getByTestId("scan-correction");
  await sheet.locator("label.chip").filter({ hasText: /^\s*ES\s*$/ }).click();
  await sheet.getByRole("button", { name: "Ajouter : Exemplaires" }).click();
  await sheet.getByTestId("scan-correction-save").click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("scans-empty")).toBeVisible();

  await context.setOffline(false);
  await expectSynced(page);
  const stock = await api.get<StockLine[]>("/stock");
  const operation = await cardId(api, CARDS.operation419);
  const aura = await cardId(api, CARDS.aura);
  expect(stock.map((line) => [line.card_id, line.language_code, line.quantity_owned]).sort()).toEqual(
    [
      [operation, "EN", 1],
      [aura, "ES", 2],
    ].sort(),
  );
});

test("en rafale : chaque carte posée se photographie seule, une seule fois, et attend dans « Lectures à valider »", async ({ page, api }) => {
  void api; // démarre le back du test
  await fakeCamera(page);
  await openApp(page);
  await expectCatalogDownloaded(page);
  await goToStock(page);
  await page.getByTestId("scans-link").click();
  await page.getByTestId("scan-start").click();
  const done = page.getByTestId("scan-camera-done");
  await showCard(page, DRAWN.operation);
  await expect(done).toHaveText("Terminer (1 carte)");
  await expect(page.getByTestId("scan-camera-hint")).toHaveText(/^Prise/);
  await showCard(page, null);
  await expect(page.getByTestId("scan-camera-hint")).toHaveText("Placez la carte dans le cadre.");
  await showCard(page, DRAWN.aura);
  await expect(done).toHaveText("Terminer (2 cartes)");
  await done.click();
  await expect(page.getByTestId("scan-camera")).toHaveCount(0);
  const names = page.getByTestId("scan-name");
  await expect(names).toHaveText([CARDS.operation419, CARDS.aura], READING);
});

test("un scan validé rejoint l'étude sans le compte, un administrateur l'y voit ; réglage coupé, rien ne part", async ({ page, api }) => {
  // Le tirage est aléatoire : ici, chaque photo est tirée.
  await page.addInitScript(() => {
    Math.random = () => 0;
  });
  await openApp(page);
  await expectCatalogDownloaded(page);
  await goToStock(page);
  await page.getByTestId("scans-link").click();
  await expect(page.getByTestId("scan-sharing")).toBeChecked();

  const items = page.getByTestId("scan-item");
  const sent = page.waitForResponse((response) => response.url().includes("/etude/contributions/") && response.request().method() === "PUT");
  await page.getByTestId("scan-import").setInputFiles(await drawnPhoto(page, DRAWN.operation));
  await expect(items).toHaveAttribute("data-status", "read", READING);
  await items.getByTestId("scan-confirm").click();
  expect((await sent).status()).toBe(204);

  await page.getByTestId("scan-sharing").setChecked(false, { force: true });
  await page.getByTestId("scan-import").setInputFiles(await drawnPhoto(page, DRAWN.aura));
  await expect(items).toHaveAttribute("data-status", "read", READING);
  await items.getByTestId("scan-confirm").click();
  await expect(page.getByTestId("scans-empty")).toBeVisible();
  await expectSynced(page);

  await api.setRole("admin");
  await page.goto("/#/etude");
  await page.reload();
  const photos = page.getByTestId("study-photo");
  await expect(photos).toHaveCount(1);
  await expect(photos).toHaveAttribute("data-source", "user-submitted");
  await expect(photos).toContainText(CARDS.operation419);
  await expect(photos.getByTestId("study-person")).toHaveCount(0);
  const image = photos.locator("img");
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalOverflow(page, `étude du scan, ${width} px`);
  }
});
