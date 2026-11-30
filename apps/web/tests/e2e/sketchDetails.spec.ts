import { expect, test, type Page } from '@playwright/test';

async function openApp(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('icancad.pinnedPanels', 'true');
    } catch {
      // Storage can be unavailable in private mode.
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('app-skeleton')).toHaveCount(0, { timeout: 120_000 });
  await expect(page.getByTestId('viewport-skeleton')).toHaveCount(0, { timeout: 120_000 });
}

/** Sketches of the model, as the timeline holds them. */
async function sketchOfTheModel(page: Page) {
  return page.evaluate(async () => {
    const url = (s: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(s));
    const doc = await import(url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts');
    const state = doc.useDocumentStore.getState();
    const model = state.project.superObjects.find(
      (candidate: { id: string }) => candidate.id === state.project.activeSuperObjectId,
    ) as {
      features: {
        id: string;
        type: string;
        name: string;
        plane: { type: string };
        entities: unknown[];
      }[];
    };
    return {
      selection: state.selection,
      sketches: model.features
        .filter((feature) => feature.type === 'sketch')
        .map((feature) => ({
          id: feature.id,
          name: feature.name,
          plane: feature.plane.type,
          entities: feature.entities.length,
        })),
    };
  });
}

async function addBox(page: Page) {
  await page.evaluate(async () => {
    const url = (s: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(s));
    const doc = await import(url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts');
    const state = doc.useDocumentStore.getState();
    if (!state.addPrimitive('Box', 'box')) throw new Error('BOX_NOT_CREATED');
    doc.useDocumentStore.getState().endFeatureEdit();
  });
  // A body that is still building cannot be picked, and a face picked from the
  // old picture would name a face the rebuild has replaced.
  await page.waitForTimeout(600);
}

test.describe('the details of a sketch', () => {
  test('starts a sketch from the right click on a selected face', async ({ page }) => {
    await openApp(page);
    await addBox(page);

    const canvas = page.getByTestId('viewport-canvas');
    const view = await canvas.boundingBox();
    // Off the middle of the frame: an isometric box meets three faces at the
    // point in the middle, and a click there is nearer the edge than a face.
    const x = view!.x + view!.width / 2 + 60;
    const y = view!.y + view!.height / 2 + 10;
    // The first click selects the body, the second one drills into the face
    // under the pointer. The pause keeps the two apart: a double click would
    // open the operation that made the face instead.
    await page.mouse.click(x, y);
    await page.waitForTimeout(400);
    await page.mouse.click(x, y);
    await expect
      .poll(async () => (await sketchOfTheModel(page)).selection[0]?.kind)
      .toBe('body-face');

    await page.mouse.click(x, y, { button: 'right' });
    await page.getByRole('menuitem', { name: 'Create sketch on face' }).click();

    // The sketch opens on the face it was started from, with no face picking.
    await expect(page.locator('.sketch-overlay')).toBeVisible();
    const started = await sketchOfTheModel(page);
    expect(started.sketches).toHaveLength(1);
    // The new sketch stands on the face the menu was opened on.
    expect(started.sketches[0]?.plane).toBe('face');
  });

  test('adds the dimension of a curve on a double click', async ({ page }) => {
    await openApp(page);
    const tools = page.locator('.tool-dock');
    await tools.getByRole('button', { name: 'Sketch', exact: true }).click();
    await page.getByRole('menuitem', { name: 'XY plane' }).click();
    await expect(page.locator('.sketch-overlay')).toBeVisible();
    // Entering a sketch animates the camera; clicks map to the settled view.
    await page.waitForTimeout(600);

    await tools.getByRole('button', { name: 'Line', exact: true }).click();
    const canvas = page.getByTestId('viewport-canvas');
    const view = await canvas.boundingBox();
    const start = [view!.x + 360, view!.y + 320];
    const end = [view!.x + 570, view!.y + 440];
    await page.mouse.click(start[0]!, start[1]!);
    await page.mouse.click(end[0]!, end[1]!);
    await page.keyboard.press('Enter');

    await tools.getByRole('button', { name: 'Select', exact: true }).click();
    await page.mouse.dblclick((start[0]! + end[0]!) / 2, (start[1]! + end[1]!) / 2);

    await expect(page.locator('.constraint-row').filter({ hasText: 'Distance' })).toHaveCount(1);
    // The value is opened for typing, so the number is set without the mouse.
    await expect(page.locator('.sketch-annotation-input')).toBeVisible();
  });
});
