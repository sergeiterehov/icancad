import { expect, test, type Page } from '@playwright/test';

async function waitForWorkspace(page: Page) {
  await expect(page.getByTestId('app-skeleton')).toHaveCount(0, { timeout: 120_000 });
  await expect(page.getByTestId('viewport-skeleton')).toHaveCount(0, { timeout: 120_000 });
}

async function openApp(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('icancad.pinnedPanels', 'true');
    } catch {
      // Storage can be unavailable in private mode.
    }
  });
  await page.goto('/');
  await waitForWorkspace(page);
}

function toolRail(page: Page) {
  return page.getByRole('navigation', { name: 'Tools' });
}

async function waitForKernelIdle(page: Page) {
  await page.waitForTimeout(250);
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const url = (suffix: string) =>
            performance
              .getEntriesByType('resource')
              .map((entry) => entry.name)
              .find((name) => name.includes(suffix));
          const kernel = await import(
            url('/src/stores/kernelStore.ts') ?? '/src/stores/kernelStore.ts'
          );
          const state = kernel.useKernelStore.getState();
          return (
            state.interactiveReady &&
            !state.tasks.some((task: { key: string | null }) => task.key === 'rebuild')
          );
        }),
      { timeout: 120_000 },
    )
    .toBe(true);
}

async function documentState(page: Page) {
  return page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const doc = await import(url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts');
    const state = doc.useDocumentStore.getState();
    const model = state.project.superObjects.find(
      (superObject: { id: string }) => superObject.id === state.project.activeSuperObjectId,
    )!;
    return {
      activeName: model.name as string,
      activeType: model.type as string,
      bodies: model.bodies.length as number,
      parameters: (model.parameters ?? []).length as number,
      superObjects: state.project.superObjects.map(
        (superObject: { id: string; name: string; type: string }) => ({
          id: superObject.id,
          name: superObject.name,
          type: superObject.type,
        }),
      ),
    };
  });
}

/** Width along X of every body the active model holds, from the kernel scene. */
async function bodySpans(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const doc = await import(url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts');
    const kernel = await import(url('/src/stores/kernelStore.ts') ?? '/src/stores/kernelStore.ts');
    const state = doc.useDocumentStore.getState();
    const model = state.project.superObjects.find(
      (superObject: { id: string }) => superObject.id === state.project.activeSuperObjectId,
    )! as { bodies: { id: string }[] };
    const meshes = kernel.useKernelStore.getState().meshes;
    return model.bodies
      .map((body: { id: string }) => meshes[body.id])
      .filter(Boolean)
      .map((mesh: { bbox: { min: number[]; max: number[] } }) =>
        Math.round(mesh.bbox.max[0]! - mesh.bbox.min[0]!),
      );
  });
}

async function addBox(page: Page) {
  await toolRail(page).getByRole('button', { name: 'Primitives' }).click();
  await page.getByRole('menuitem', { name: 'Cube' }).click();
  await page.keyboard.press('Escape');
  await waitForKernelIdle(page);
}

function switcherRow(page: Page, name: string) {
  return page
    .getByTestId('model-switcher')
    .locator('.model-row')
    .filter({ has: page.getByText(name, { exact: true }) })
    .first();
}

async function openSwitcher(page: Page) {
  const switcher = page.getByTestId('model-switcher');
  const toggle = switcher.locator('.disclosure-toggle');
  if ((await switcher.locator('.model-list').count()) === 0) await toggle.click();
}

async function switchTo(page: Page, name: string) {
  await openSwitcher(page);
  await switcherRow(page, name).locator('button.tree-main').click();
  await waitForKernelIdle(page);
}

test('a component repeats its part, follows its parameters and publishes what is visible', async ({
  page,
}) => {
  await openApp(page);
  await addBox(page);
  expect((await documentState(page)).bodies).toBe(1);

  // A model becomes a component and leaves an instance of itself behind.
  await openSwitcher(page);
  await switcherRow(page, 'Model').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Create component from model' }).click();
  await waitForKernelIdle(page);

  let state = await documentState(page);
  expect(state.activeName).toBe('Model');
  expect(
    state.superObjects.map((superObject: { name: string }) => superObject.name).sort(),
  ).toEqual(['Component Model', 'Model']);
  expect(state.bodies).toBe(1);

  // The primitives menu lists the component behind its heading.
  await toolRail(page).getByRole('button', { name: 'Primitives' }).click();
  await expect(page.getByRole('menuitem', { name: 'Component Model', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Component Model', exact: true }).click();
  await page.keyboard.press('Escape');
  await waitForKernelIdle(page);
  state = await documentState(page);
  expect(state.bodies).toBe(2);

  // The form of the component is a table in the right panel: code and default.
  await switchTo(page, 'Component Model');
  expect((await documentState(page)).activeType).toBe('component');
  const componentTab = page.getByTestId('right-panel-tabs').getByRole('button', {
    name: 'Component',
  });
  await expect(componentTab).toHaveAttribute('data-active', 'true');
  const parameters = page.getByTestId('component-parameters');
  await expect(parameters).toBeVisible();
  await parameters.getByRole('button', { name: 'Add parameter' }).click();
  const code = parameters.getByRole('textbox', { name: /Code for formulas/ });
  await code.fill('w');
  await code.blur();
  const fallback = parameters.getByRole('textbox', { name: /Default/ });
  await fallback.fill('10');
  await fallback.blur();
  await page.keyboard.press('Escape');

  // The cube of the component reads the parameter, so every instance follows it.
  await page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const doc = await import(url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts');
    const store = doc.useDocumentStore.getState();
    const project = store.project;
    const model = project.superObjects.find(
      (superObject: { id: string }) => superObject.id === project.activeSuperObjectId,
    )! as { features: { id: string; type: string }[]; parameters: { name: string }[] };
    const box = model.features.find((feature) => feature.type === 'primitive')!;
    store.setFeatureParameter(box.id, 'params.dx', { formula: model.parameters[0]!.name });
  });

  await switchTo(page, 'Model');
  await expect.poll(async () => bodySpans(page)).toEqual([10, 10]);

  // The default is what an instance without an override builds.
  await page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const doc = await import(url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts');
    const store = doc.useDocumentStore.getState();
    const project = store.project;
    const component = project.superObjects.find(
      (superObject: { type: string }) => superObject.type === 'component',
    )! as { id: string; parameters: { id: string }[] };
    store.updateComponentParameter(component.id, component.parameters[0]!.id, { default: '20' });
  });
  await expect.poll(async () => bodySpans(page)).toEqual([20, 20]);

  // An override belongs to its own instance: the other one keeps the default.
  await page.locator('.timeline-op').first().click();
  const value = page.getByTestId('inspector').getByRole('textbox', { name: 'w' });
  await value.fill('30');
  await value.blur();
  await page.keyboard.press('Escape');
  await waitForKernelIdle(page);
  await expect.poll(async () => bodySpans(page)).toEqual([30, 20]);

  // A preview preset builds the component with its own values.
  await switchTo(page, 'Component Model');
  const presets = page.getByTestId('component-presets');
  await expect(presets).toBeVisible();
  // No variants yet: the section is its heading and the plus, nothing else.
  await expect(presets.getByRole('radio')).toHaveCount(0);
  await presets.getByRole('button', { name: 'Add preset' }).click();
  // The chosen variant builds the component; "Default" is the component itself.
  await expect(presets.getByRole('radio')).toHaveCount(2);
  await expect(presets.getByRole('radio', { name: 'Preset' })).toBeChecked();
  const presetValue = presets.getByTestId('preset-values').getByRole('textbox', { name: 'w' });
  await presetValue.fill('35');
  await presetValue.blur();
  await page.keyboard.press('Escape');
  await expect.poll(async () => bodySpans(page)).toEqual([35]);

  // Hiding an object inside the component is what keeps it inside.
  const bodyRow = page.locator('.tree-row').filter({ hasText: 'Cube' });
  await bodyRow.hover();
  await bodyRow.getByRole('button', { name: 'Hide' }).click();
  await waitForKernelIdle(page);

  await switchTo(page, 'Model');
  expect((await documentState(page)).bodies).toBe(0);
});

/** Where the grips of the selected operation are on screen. */
async function handleScreens(page: Page) {
  return page.evaluate(async () => {
    const loaded = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((name) => name.includes('/src/viewport/handle.ts'));
    const module = await import(loaded ?? '/src/viewport/handle.ts');
    return (module.getViewport()?.getHandles?.() ?? []) as Array<{
      id: string;
      originX: number;
      originY: number;
      tipX: number;
      tipY: number;
    }>;
  });
}

/** The placement of the instance the active model holds. */
async function instancePlacement(page: Page) {
  return page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const doc = await import(url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts');
    const state = doc.useDocumentStore.getState();
    const model = state.project.superObjects.find(
      (superObject: { id: string }) => superObject.id === state.project.activeSuperObjectId,
    )! as { features: Array<{ type: string; transform?: { translation: number[] } }> };
    const instance = model.features.find((feature) => feature.type === 'component');
    return instance?.transform?.translation ?? null;
  });
}

test('an instance is placed by its own grips', async ({ page }) => {
  await openApp(page);
  await addBox(page);
  await openSwitcher(page);
  await switcherRow(page, 'Model').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Create component from model' }).click();
  await waitForKernelIdle(page);

  // The conversion leaves an instance behind, and it is what the model holds.
  await page.locator('.timeline-op').first().click();
  await waitForKernelIdle(page);

  // The grips of a transform operation without the one that sizes it.
  const handles = await handleScreens(page);
  expect(handles.filter((handle) => handle.id.includes(':rotate:'))).toHaveLength(3);
  expect(handles.filter((handle) => handle.id.endsWith(':move:x'))).toHaveLength(1);
  expect(handles.filter((handle) => handle.id.includes(':scale'))).toHaveLength(0);
  expect(await instancePlacement(page)).toEqual([0, 0, 0]);

  // The ball is the grip that moves the instance across the view.
  const ball = handles.find((handle) => handle.id.endsWith(':move:plane'))!;
  await page.mouse.move(ball.originX, ball.originY);
  await page.waitForTimeout(150);
  await page.mouse.down();
  for (let step = 1; step <= 6; step += 1) {
    await page.mouse.move(ball.originX + (60 * step) / 6, ball.originY);
    await page.waitForTimeout(40);
  }
  await page.mouse.up();
  await page.waitForTimeout(600);

  // The placement the fields read moved with the grip.
  const moved = await instancePlacement(page);
  expect(moved).not.toEqual([0, 0, 0]);
  const field = page.getByTestId('inspector').getByRole('textbox', { name: /^Position X/ });
  await expect(field).toHaveValue(String(moved![0]));
});

test('a component turns back into a model after a confirmation', async ({ page }) => {
  await openApp(page);
  await waitForKernelIdle(page);

  // A project without components keeps the primitives menu as it was.
  await toolRail(page).getByRole('button', { name: 'Primitives' }).click();
  await expect(page.locator('.context-menu-heading')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page
    .getByTestId('model-switcher')
    .getByRole('button', { name: 'Add', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Component' }).click();
  await page.keyboard.press('Escape');

  // A part sees the components it may insert; the section is named in the plural.
  await switchTo(page, 'Model');
  await toolRail(page).getByRole('button', { name: 'Primitives' }).click();
  await expect(page.locator('.context-menu-heading')).toHaveText('Components');
  await page.keyboard.press('Escape');

  await openSwitcher(page);
  await switcherRow(page, 'Component').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Convert to model' }).click();
  await expect(page.getByTestId('component-convert-dialog')).toBeVisible();
  await page
    .getByTestId('component-convert-dialog')
    .getByRole('button', { name: 'Convert' })
    .click();

  const state = await documentState(page);
  expect(state.superObjects.map((superObject: { type: string }) => superObject.type)).toEqual([
    'model',
    'model',
  ]);

  // Without components the menu is primitives only again.
  await toolRail(page).getByRole('button', { name: 'Primitives' }).click();
  await expect(page.locator('.context-menu-heading')).toHaveCount(0);
});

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

test('the settings tabs follow what is on screen', async ({ page }) => {
  await openApp(page);
  await waitForKernelIdle(page);

  const tabs = page.getByTestId('right-panel-tabs');
  // Two tabs are fixtures — the super-object and the sections — and they are
  // named after what they configure, not after the project on screen.
  await expect(tabs.getByRole('button', { name: 'Model', exact: true })).toBeVisible();
  await expect(tabs.getByRole('button', { name: 'Sections' })).toBeVisible();
  await expect(tabs.getByRole('button', { name: 'Project', exact: true })).toBeVisible();

  // Selecting an operation adds its tab and opens it: the user picked it to work
  // on it.
  await addBox(page);
  await page.locator('.timeline-op').first().click();
  await expect(tabs.getByRole('button', { name: 'Operation', exact: true })).toHaveAttribute(
    'data-active',
    'true',
  );
  await expect(page.getByTestId('inspector')).toBeVisible();

  // The sections open from the switch in their own header.
  await openRightDock(page);
  await tabs.getByRole('button', { name: 'Sections' }).click();
  const sectionSwitch = page.getByTestId('section-panel').getByRole('switch', { name: 'Sections' });
  await expect(sectionSwitch).toHaveAttribute('aria-checked', 'true');
  await sectionSwitch.click();
  await expect(sectionSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.section-plane')).toHaveCount(0);
});
