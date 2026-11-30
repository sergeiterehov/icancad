import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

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

async function commitOperation(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  await waitForKernelIdle(page);
}

test('threads a cylinder side and shows the operation', async ({ page }) => {
  await openApp(page);
  await page
    .getByRole('navigation', { name: 'Tools' })
    .getByRole('button', { name: 'Primitives' })
    .click();
  await page.getByRole('menuitem', { name: 'Cylinder' }).click();
  await commitOperation(page);

  await page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const doc = await import(url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts');
    const kernel = await import(url('/src/stores/kernelStore.ts') ?? '/src/stores/kernelStore.ts');
    const quick = await import(url('/src/quick/thread.ts') ?? '/src/quick/thread.ts');
    const store = doc.useDocumentStore.getState();
    const project = store.project;
    const model = project.superObjects.find(
      (candidate: { id: string }) => candidate.id === project.activeSuperObjectId,
    );
    const body = model.bodies[0];
    const mesh = kernel.useKernelStore.getState().meshes[body.id];
    const faceId = mesh.faceCylinders.findIndex(
      (cylinder: { full: boolean; external: boolean } | null) =>
        cylinder?.full && cylinder.external,
    );
    if (faceId < 0) throw new Error('no cylindrical face');
    const picked = quick.threadFaceRefFromPick(mesh, body.id, faceId);
    if (!picked) throw new Error('could not build a thread face reference');
    const id = store.addThread('Thread', {
      faceRefs: [picked.ref],
      mode: 'cut',
      external: picked.external,
    });
    if (!id) throw new Error('thread operation was not created');
  });

  await waitForKernelIdle(page);
  const inspector = page.getByTestId('inspector');
  await expect(inspector).toContainText('Thread');
  await expect(inspector).toContainText('Cut');
  // A preset owns the profile, so its numbers are read, not typed.
  await expect(inspector).toContainText('M10×1.5');
  await expect(inspector.getByRole('textbox', { name: 'Pitch' })).toHaveCount(0);

  // An unset length reads as the placeholder, and zero is a value the fields
  // take: neither of them may be mistaken for an empty field.
  const length = inspector.getByRole('textbox', { name: 'Length' });
  await expect(length).toHaveValue('');
  await expect(length).toHaveAttribute('placeholder', 'whole face');
  const second = inspector.getByRole('textbox', { name: 'Second direction' });
  await second.click();
  await second.fill('2');
  await second.press('Enter');
  await expect(second).toHaveValue('2');
  await second.fill('0');
  await second.press('Enter');
  await expect(second).toHaveValue('0');

  // The preview is a mesh over the untouched body, so the body must still be
  // the plain cylinder until the operation is committed.
  const previewMin = await page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const kernel = await import(url('/src/stores/kernelStore.ts') ?? '/src/stores/kernelStore.ts');
    const state = kernel.useKernelStore.getState();
    const meshes = state.meshes as Record<string, { positions: Float32Array }>;
    let min = Infinity;
    for (const mesh of Object.values(meshes)) {
      for (let index = 0; index < mesh.positions.length; index += 3) {
        const radius = Math.hypot(mesh.positions[index]!, mesh.positions[index + 1]!);
        if (radius > 1 && radius < min) min = radius;
      }
    }
    return { min, ghosts: state.preview?.ghosts?.length ?? 0 };
  });
  expect(previewMin.min).toBeGreaterThan(9.9);
  expect(previewMin.ghosts).toBeGreaterThan(0);

  await commitOperation(page);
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
          const meshes = kernel.useKernelStore.getState().meshes as Record<
            string,
            { positions: Float32Array }
          >;
          let min = Infinity;
          for (const mesh of Object.values(meshes)) {
            for (let index = 0; index < mesh.positions.length; index += 3) {
              const radius = Math.hypot(mesh.positions[index]!, mesh.positions[index + 1]!);
              if (radius > 1 && radius < min) min = radius;
            }
          }
          return min;
        }),
      { timeout: 180_000 },
    )
    .toBeLessThan(9.5);
});

test('opens the thread fixture and rebuilds the nut', async ({ page }) => {
  await openApp(page);
  await page
    .getByTestId('import-project')
    .setInputFiles(fileURLToPath(new URL('../../../../test-models/threads.icad', import.meta.url)));
  await waitForKernelIdle(page);

  await page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const doc = await import(url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts');
    const store = doc.useDocumentStore.getState();
    const model = store.project.superObjects.find(
      (candidate: { name: string }) => candidate.name === 'Nut cut',
    );
    if (!model) throw new Error('the fixture has no Nut cut model');
    store.setActiveModel(model.id);
  });
  await waitForKernelIdle(page);

  const errors = await page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const kernel = await import(url('/src/stores/kernelStore.ts') ?? '/src/stores/kernelStore.ts');
    const state = kernel.useKernelStore.getState();
    return {
      errors: Object.values(state.featureErrors),
      bodyErrors: Object.keys(state.featureBodyErrors),
      objectErrors: Object.keys(state.featureObjectErrors),
      bodies: Object.keys(state.meshes).length,
    };
  });
  expect(errors.errors).toEqual([]);
  expect(errors.bodyErrors).toEqual([]);
  expect(errors.objectErrors).toEqual([]);
  expect(errors.bodies).toBeGreaterThan(0);

  const inside = await page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const kernel = await import(url('/src/stores/kernelStore.ts') ?? '/src/stores/kernelStore.ts');
    const meshes = kernel.useKernelStore.getState().meshes as Record<
      string,
      { positions: Float32Array }
    >;
    let min = Infinity;
    let max = -Infinity;
    for (const mesh of Object.values(meshes)) {
      for (let index = 0; index < mesh.positions.length; index += 3) {
        const radius = Math.hypot(mesh.positions[index]!, mesh.positions[index + 1]!);
        if (radius > 1 && radius < 6) {
          min = Math.min(min, radius);
          max = Math.max(max, radius);
        }
      }
    }
    return { min, max };
  });
  // The nut's hole starts at Ø8.5; the internal cut reaches Ø10.
  expect(inside.max).toBeGreaterThan(5.0);

  await page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const doc = await import(url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts');
    const store = doc.useDocumentStore.getState();
    const model = store.project.superObjects.find(
      (candidate: { name: string }) => candidate.name === 'Nut add',
    );
    if (!model) throw new Error('the fixture has no Nut add model');
    store.setActiveModel(model.id);
  });
  await waitForKernelIdle(page);
  const addInside = await page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const kernel = await import(url('/src/stores/kernelStore.ts') ?? '/src/stores/kernelStore.ts');
    const state = kernel.useKernelStore.getState();
    const meshes = state.meshes as Record<string, { positions: Float32Array }>;
    let min = Infinity;
    for (const mesh of Object.values(meshes)) {
      for (let index = 0; index < mesh.positions.length; index += 3) {
        const radius = Math.hypot(mesh.positions[index]!, mesh.positions[index + 1]!);
        if (radius > 1 && radius < 6) min = Math.min(min, radius);
      }
    }
    return { errors: Object.values(state.featureErrors), min };
  });
  expect(addInside.errors).toEqual([]);
  // The added rib grows inward from the Ø10 hole to the Ø8.16 root.
  expect(addInside.min).toBeLessThan(4.3);
});

test('opens the 3D menu on a threaded surface', async ({ page }) => {
  await openApp(page);
  await page
    .getByRole('navigation', { name: 'Tools' })
    .getByRole('button', { name: 'Primitives' })
    .click();
  await page.getByRole('menuitem', { name: 'Cylinder' }).click();
  await commitOperation(page);

  await page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const doc = await import(url('/src/stores/documentStore.ts') ?? '/src/stores/documentStore.ts');
    const kernel = await import(url('/src/stores/kernelStore.ts') ?? '/src/stores/kernelStore.ts');
    const quick = await import(url('/src/quick/thread.ts') ?? '/src/quick/thread.ts');
    const store = doc.useDocumentStore.getState();
    const project = store.project;
    const model = project.superObjects.find(
      (candidate: { id: string }) => candidate.id === project.activeSuperObjectId,
    );
    const body = model.bodies[0];
    const mesh = kernel.useKernelStore.getState().meshes[body.id];
    const faceId = mesh.faceCylinders.findIndex(
      (cylinder: { full: boolean; external: boolean } | null) =>
        cylinder?.full && cylinder.external,
    );
    const picked = quick.threadFaceRefFromPick(mesh, body.id, faceId);
    store.addThread('Thread', {
      faceRefs: [picked.ref],
      mode: 'cut',
      external: picked.external,
    });
  });
  await waitForKernelIdle(page);
  await commitOperation(page);
  await page.evaluate(async () => {
    const url = (suffix: string) =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => name.includes(suffix));
    const handle = await import(url('/src/viewport/handle.ts') ?? '/src/viewport/handle.ts');
    handle.getViewport()?.fit();
  });
  await page.waitForTimeout(500);

  // A thread is thousands of faces barely a pixel wide, so a right click nearly
  // always lands on an edge of one of them: the menu has to open on the body
  // all the same, and name the thread that cut it.
  const canvas = page.getByTestId('viewport-canvas');
  const view = (await canvas.boundingBox())!;
  const menu = page.getByRole('menu');
  for (const dy of [-60, 0, 60]) {
    await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2 + dy, {
      button: 'right',
    });
    await expect(menu.locator('[data-menu-id="open-operation"]')).toHaveText('Thread');
    await expect(menu.locator('[data-menu-id="object-name"]')).toHaveText('Cylinder');
    await page.mouse.click(view.x + 3, view.y + 3);
    await expect(menu).toHaveCount(0);
  }
});
