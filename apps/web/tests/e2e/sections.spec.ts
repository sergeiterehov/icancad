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

interface HandleScreen {
  id: string;
  originX: number;
  originY: number;
  tipX: number;
  tipY: number;
}

async function handleScreens(page: Page): Promise<HandleScreen[]> {
  return page.evaluate(async () => {
    const loaded = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((name) => name.includes('/src/viewport/handle.ts'));
    const module = await import(loaded ?? '/src/viewport/handle.ts');
    return (module.getViewport()?.getHandles?.() ?? []) as HandleScreen[];
  });
}

/** The planes the model carries, and the turn each of them has. */
async function sectionPlanes(page: Page) {
  return page.evaluate(async () => {
    const url = (s: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(s));
    const doc = await import(url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts');
    const store = doc.useDocumentStore.getState();
    const model = store.project.superObjects.find(
      (candidate: { id: string }) => candidate.id === store.project.activeSuperObjectId,
    ) as {
      view: { sectionPlanes: { normal: number[]; offset: number; rotation?: number[] }[] };
    };
    return model.view.sectionPlanes.map((plane) => ({
      normal: plane.normal,
      offset: plane.offset,
      rotation: plane.rotation ?? null,
    }));
  });
}

async function addBox(page: Page) {
  const tools = page.getByRole('navigation', { name: 'Tools' });
  await tools.getByRole('button', { name: 'Primitives' }).click();
  await page.getByRole('menuitem', { name: 'Cube' }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
}

/** The switch in the sections header: what turns the planes on and off. */
function sectionSwitch(page: Page) {
  return page.getByTestId('section-panel').getByRole('switch', { name: 'Sections' });
}

/** The right dock may have tucked away; a field in it needs it open and kept. */
async function openRightDock(page: Page) {
  const dock = page.locator('.dock-right');
  if ((await dock.getAttribute('data-open')) === 'true') return;
  // A hover only lends the panel: the tests that follow need it to stay while
  // the pointer is busy elsewhere.
  await page.evaluate(async () => {
    const uiUrl = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((name) => name.includes('/src/stores/uiStore.ts'));
    const ui = await import(uiUrl ?? '/src/stores/uiStore.ts');
    ui.useUiStore.getState().setPinnedPanels(true);
    ui.useUiStore.getState().setRightDockOpen(true);
  });
  await expect(dock).toHaveAttribute('data-open', 'true');
}

async function openSections(page: Page) {
  await openRightDock(page);
  await page.getByTestId('right-panel-tabs').getByRole('button', { name: 'Sections' }).click();
}

async function turnOnSections(page: Page) {
  await addBox(page);
  await openSections(page);
  const toggle = sectionSwitch(page);
  if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
  await page.getByRole('button', { name: 'Add plane' }).click();
  await expect(page.locator('.section-plane').first()).toBeVisible();
  await page.waitForTimeout(500);
}

test.describe('turning sections on', () => {
  test('brings the inspector out like a hover, and it steps back on its own', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('app-skeleton')).toHaveCount(0, { timeout: 120_000 });
    await expect(page.getByTestId('viewport-skeleton')).toHaveCount(0, { timeout: 120_000 });

    const right = page.locator('.dock-right');
    await expect(right).toHaveAttribute('data-open', 'false', { timeout: 15_000 });
    // The pointer stands over the model, not over the panel.
    await page.mouse.move(640, 300);

    // The switch lives inside the panel, so it is thrown from the store here:
    // what is under test is the panel coming out to meet the hand that turned
    // the sections on, the way a hover does.
    await page.evaluate(async () => {
      const url = (name: string) =>
        performance
          .getEntriesByType('resource')
          .map((entry) => entry.name)
          .find((candidate) => candidate.includes(name));
      const ui = await import(url('/src/stores/uiStore.ts') ?? '/src/stores/uiStore.ts');
      const doc = await import(
        url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts'
      );
      const modelId = doc.useDocumentStore.getState().project.activeSuperObjectId;
      ui.useUiStore.getState().setSectionEnabled(modelId, true);
    });
    await expect(right).toHaveAttribute('data-open', 'true');
    // The tabs are the panel's own fixtures, and the sections are among them.
    await expect(page.getByTestId('right-panel-tabs')).toBeVisible();
    await expect(
      page.getByTestId('right-panel-tabs').getByRole('button', { name: 'Sections' }),
    ).toBeVisible();

    // Nothing is on the panel, so the same pause a departure gives it takes it
    // away again.
    await expect(right).toHaveAttribute('data-open', 'false', { timeout: 5_000 });

    // Coming to its edge keeps it, as any hover does.
    const width = page.viewportSize()!.width;
    await page.mouse.move(width - 4, 300);
    await expect(right).toHaveAttribute('data-open', 'true');
    await page.waitForTimeout(1500);
    await expect(right).toHaveAttribute('data-open', 'true');
  });
});

test.describe('section plane handles', () => {
  test('show an arrow and two rings per plane, and the toggle takes them away', async ({
    page,
  }) => {
    await openApp(page);
    await turnOnSections(page);

    const ids = async () => (await handleScreens(page)).map((handle) => handle.id);
    await expect.poll(ids).toHaveLength(3);
    expect((await ids()).filter((id) => id.endsWith(':offset'))).toHaveLength(1);
    expect((await ids()).filter((id) => id.includes(':rotate:'))).toHaveLength(2);

    const toggle = page.getByTestId('section-handles-toggle');
    await expect(toggle).toHaveAttribute('data-active', 'true');
    await toggle.click();
    await expect.poll(ids).toHaveLength(0);
    await toggle.click();
    await expect.poll(ids).toHaveLength(3);

    // The wish is a session setting: sections off and on keeps the grips away.
    await toggle.click();
    const switches = sectionSwitch(page);
    await switches.click();
    await expect(page.getByTestId('section-handles-toggle')).toHaveCount(0);
    await switches.click();
    await expect(page.getByTestId('section-handles-toggle')).not.toHaveAttribute(
      'data-active',
      'true',
    );
    await expect.poll(ids).toHaveLength(0);
    await page.getByTestId('section-handles-toggle').click();
    await expect.poll(ids).toHaveLength(3);

    // A hidden plane cuts nothing, so it carries no grips either.
    const plane = page.locator('.section-plane').first();
    await plane.getByRole('button', { name: 'Hide plane' }).click();
    await expect.poll(ids).toHaveLength(0);
    await expect(plane.getByRole('textbox', { name: 'Offset' })).toBeDisabled();
    await expect(plane.getByRole('combobox', { name: 'Plane orientation' })).toBeDisabled();
    await expect(plane.getByRole('button', { name: 'Remove plane' })).toBeEnabled();
  });

  test('gives the grips away while an operation is configured', async ({ page }) => {
    await openApp(page);
    await turnOnSections(page);
    const sectionIds = async () =>
      (await handleScreens(page))
        .map((handle) => handle.id)
        .filter((id) => id.startsWith('section:'));
    await expect.poll(sectionIds).toHaveLength(3);

    // The operation's own handles and the section's would share the view.
    await page.locator('.timeline-op').first().click();
    await expect.poll(sectionIds).toHaveLength(0);

    await page.keyboard.press('Escape');
    await expect.poll(sectionIds).toHaveLength(3);
  });

  test('slide the cut along the plane normal', async ({ page }) => {
    await openApp(page);
    await turnOnSections(page);

    const arrow = (await handleScreens(page)).find((handle) => handle.id.endsWith(':offset'));
    expect(arrow).toBeTruthy();
    const dx = arrow!.tipX - arrow!.originX;
    const dy = arrow!.tipY - arrow!.originY;
    const reach = Math.hypot(dx, dy) || 1;
    await page.mouse.move(arrow!.tipX, arrow!.tipY);
    await page.mouse.down();
    for (let step = 1; step <= 8; step += 1) {
      await page.mouse.move(
        arrow!.tipX + ((dx / reach) * 60 * step) / 8,
        arrow!.tipY + ((dy / reach) * 60 * step) / 8,
      );
      await page.waitForTimeout(30);
    }
    await page.mouse.up();

    // The handle points the way the cut runs, and the field the panel shows is
    // the same number the drag wrote.
    await expect.poll(async () => (await sectionPlanes(page))[0]?.offset).not.toBe(0);
    const value = (await sectionPlanes(page))[0]!.offset;
    expect(value).toBeGreaterThan(0);
    await expect(
      page.locator('.section-plane').first().getByRole('textbox', { name: 'Offset' }),
    ).toHaveValue(String(value));
  });

  test('turn the plane with a ring and give the turn back', async ({ page }) => {
    await openApp(page);
    await turnOnSections(page);

    const ring = (await handleScreens(page)).find((handle) => handle.id.endsWith(':rotate:0'));
    expect(ring).toBeTruthy();
    // The grip reports the ring's own direction of travel, so the drag follows it.
    const dx = ring!.tipX - ring!.originX;
    const dy = ring!.tipY - ring!.originY;
    const reach = Math.hypot(dx, dy) || 1;
    await page.mouse.move(ring!.originX, ring!.originY);
    await page.mouse.down();
    for (let step = 1; step <= 8; step += 1) {
      await page.mouse.move(
        ring!.originX + ((dx / reach) * 60 * step) / 8,
        ring!.originY + ((dy / reach) * 60 * step) / 8,
      );
      await page.waitForTimeout(30);
    }
    await page.mouse.up();

    await expect.poll(async () => (await sectionPlanes(page))[0]?.rotation).not.toBeNull();
    const turned = (await sectionPlanes(page))[0]!;
    // The axis pose is not touched: the turn is a state of its own.
    expect(turned.normal).toEqual([0, 1, 0]);
    expect(turned.rotation?.[0] ?? 0).not.toBe(0);

    const reset = page.getByTestId('section-reset-rotation');
    await expect(reset).toHaveAttribute('data-active', 'true');
    await reset.click();
    await expect.poll(async () => (await sectionPlanes(page))[0]?.rotation).toBeNull();
    await expect(reset).toHaveCount(0);
    await expect(
      page.locator('.section-plane').first().getByRole('combobox', { name: 'Plane orientation' }),
    ).toHaveValue('y');
  });

  test('drops a face for plane X with the cross, and brings the handles back', async ({ page }) => {
    await openApp(page);
    await turnOnSections(page);

    const toggle = page.getByTestId('section-handles-toggle');
    await toggle.click();
    await expect.poll(async () => (await handleScreens(page)).length).toBe(0);

    const plane = page.locator('.section-plane').first();
    // The face mode swaps the dropdown for a picker that already carries a cross.
    await plane.getByRole('combobox', { name: 'Plane orientation' }).selectOption('face');
    const picker = page.getByTestId('section-face-picker');
    await expect(picker).toBeVisible();
    await picker.locator('.picker-field-clear').click();

    await expect(plane.getByRole('combobox', { name: 'Plane orientation' })).toHaveValue('x');

    // The last plane goes away with its grips; the next one comes back with the
    // handles on, as a plane added to an empty list always does.
    await plane.getByRole('button', { name: 'Remove plane' }).click();
    await expect(page.locator('.section-plane')).toHaveCount(0);
    await page.getByRole('button', { name: 'Add plane' }).click();
    await expect(page.locator('.section-plane')).toHaveCount(1);
    await expect.poll(async () => (await handleScreens(page)).length).toBe(3);
    await expect(page.getByTestId('section-handles-toggle')).toHaveAttribute('data-active', 'true');
  });
});
