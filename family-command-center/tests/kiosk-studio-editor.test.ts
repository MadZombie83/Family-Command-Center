import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultKioskStudio,
  kioskStudioSchema,
  presetPage,
  previewAccessAllowed,
  previewPageFor,
} from '../shared/kiosk-studio.js';
import {
  KIOSK_PREVIEW_TARGETS,
  addDisplayProfile,
  cloneStudio,
  discardStudioDraft,
  managerDisplayId,
  managerProfile,
  managerSelection,
  previewFrame,
  previewScale,
  previewTarget,
  previewUrl,
  parsePreviewText,
} from '../shared/kiosk-studio-editor.js';

function studioWithKitchen() {
  const studio = defaultKioskStudio();
  const kitchen = presetPage('kitchen');
  studio.displays.push({
    id: 'kitchen',
    name: 'Kitchen',
    navigation: 'manual',
    idlePauseSeconds: 15,
    homePageId: kitchen.id,
    pages: [kitchen],
    textScale: 100,
    strongText: false,
  });
  return studio;
}

test('the Page Manager selects the chosen display and falls back to the household default', () => {
  const studio = studioWithKitchen();
  const snapshot = cloneStudio(studio);

  assert.equal(managerProfile(studio, null), studio);
  assert.equal(managerProfile(studio, 'missing'), studio, 'a dead key edits the household default');
  assert.equal(managerDisplayId(studio, 'missing'), null);
  assert.equal(managerDisplayId(studio, 'kitchen'), 'kitchen');
  assert.equal(managerProfile(studio, 'kitchen').homePageId, 'kitchen');
  assert.equal(managerProfile(studio, 'kitchen').navigation, 'manual');
  const selected = managerSelection(studio, 'kitchen');
  assert.equal(selected.displayId, 'kitchen');
  assert.equal(selected.display?.name, 'Kitchen');
  assert.equal(selected.profile, selected.display, 'the profile is the selected display');
  const fallback = managerSelection(studio, 'missing');
  assert.equal(fallback.displayId, null);
  assert.equal(fallback.display, null);
  assert.equal(fallback.profile, studio);
  assert.deepEqual(studio, snapshot, 'selection never mutates the saved studio');
});

test('Add display clones the profile being edited, including its pages and timing', () => {
  const studio = studioWithKitchen();

  const fromDefault = addDisplayProfile(studio, null);
  const copiedDefault = fromDefault.studio.displays.find((display) => display.id === fromDefault.displayId)!;
  assert.equal(fromDefault.displayId, 'display');
  assert.deepEqual(copiedDefault.pages, studio.pages);
  assert.notEqual(copiedDefault.pages, studio.pages, 'pages are copied, not shared');
  assert.equal(copiedDefault.navigation, studio.navigation);
  assert.equal(copiedDefault.homePageId, studio.homePageId);
  assert.equal(kioskStudioSchema.safeParse(fromDefault.studio).success, true);

  const fromKitchen = addDisplayProfile(studio, 'kitchen');
  const copiedKitchen = fromKitchen.studio.displays.find((display) => display.id === fromKitchen.displayId)!;
  assert.deepEqual(copiedKitchen.pages, studio.displays[0]!.pages);
  assert.equal(copiedKitchen.navigation, 'manual');
  assert.equal(copiedKitchen.idlePauseSeconds, 15);
  assert.equal(copiedKitchen.homePageId, 'kitchen');
  assert.equal(fromKitchen.studio.displays[0]!.pages.length, 1, 'the source display is untouched');
  assert.equal(kioskStudioSchema.safeParse(fromKitchen.studio).success, true);
});

test('a cloned display can diverge without changing the profile it came from', () => {
  const studio = studioWithKitchen();
  const { studio: withCopy, displayId } = addDisplayProfile(studio, 'kitchen');
  const copy = withCopy.displays.find((display) => display.id === displayId)!;
  copy.pages[0]!.name = 'Kitchen copy';
  copy.pages[0]!.dwellSeconds = 120;
  copy.homePageId = copy.pages[0]!.id;
  copy.navigation = 'automatic';

  assert.equal(withCopy.displays[0]!.pages[0]!.name, 'Kitchen');
  assert.equal(withCopy.displays[0]!.pages[0]!.dwellSeconds, 30);
  assert.equal(withCopy.displays[0]!.navigation, 'manual');
  assert.equal(studio.displays[0]!.pages[0]!.name, 'Kitchen');
});

test('adding several displays keeps every key unique and valid', () => {
  let studio = defaultKioskStudio();
  for (let index = 0; index < 3; index += 1) {
    const result = addDisplayProfile(studio, null);
    studio = result.studio;
  }
  assert.deepEqual(studio.displays.map((display) => display.id), ['display', 'display-2', 'display-3']);
  assert.equal(new Set(studio.displays.map((display) => display.id)).size, 3);
  assert.equal(kioskStudioSchema.safeParse(studio).success, true);
});

test('Discard restores saved pages and drops a display key that no longer exists', () => {
  const saved = studioWithKitchen();
  const snapshot = cloneStudio(saved);
  const { studio: dirty, displayId } = addDisplayProfile(saved, 'kitchen');
  dirty.pages[0]!.name = 'Unsaved household edit';
  dirty.displays[0]!.pages[0]!.name = 'Unsaved kitchen edit';

  const reset = discardStudioDraft(saved, displayId);
  assert.deepEqual(reset.studio, snapshot, 'the saved studio comes back exactly');
  assert.notEqual(reset.studio, saved, 'the draft is a fresh copy, not the saved object');
  assert.equal(reset.studio.pages[0]!.name, snapshot.pages[0]!.name);
  assert.equal(reset.studio.displays.length, 1);
  assert.equal(reset.studio.displays[0]!.pages[0]!.name, 'Kitchen');
  assert.equal(reset.editingDisplay, null, 'a deleted display cannot stay selected');
});

test('Discard keeps a display key that still exists', () => {
  const saved = studioWithKitchen();
  const reset = discardStudioDraft(saved, 'kitchen');
  assert.equal(reset.editingDisplay, 'kitchen');
  assert.deepEqual(reset.studio, saved);
});

test('preview access requires a household manager and respects page access', () => {
  const studio = defaultKioskStudio();
  assert.equal(previewAccessAllowed(undefined), false);
  assert.equal(previewAccessAllowed({}), false);
  assert.equal(previewAccessAllowed({ manage_household: false }), false);
  assert.equal(previewAccessAllowed({ manage_household: true }), true);

  // Finances ships disabled: a manager may still inspect the page, but the
  // query string alone never opens it.
  const finances = studio.pages.find((page) => page.id === 'finances')!;
  assert.equal(finances.enabled, false);
  assert.equal(previewPageFor(studio, 'finances', { manage_household: true }, true)?.id, 'finances');
  assert.equal(previewPageFor(studio, 'finances', { manage_household: false }, true), null);
  assert.equal(previewPageFor(studio, 'finances', {}, true), null);
  assert.equal(previewPageFor(studio, 'finances', { manage_household: true }, false), null);

  const restricted = presetPage('calendar', { id: 'restricted-calendar' });
  restricted.requiredAccess = 'view_finances';
  studio.pages.push(restricted);
  assert.equal(
    previewPageFor(studio, 'restricted-calendar', { manage_household: true }, true),
    null,
    'a manager cannot preview a page their own profile cannot view',
  );
  assert.equal(
    previewPageFor(studio, 'restricted-calendar', { manage_household: true, view_finances: true }, true)?.id,
    'restricted-calendar',
  );
  assert.equal(previewPageFor(studio, 'missing', { manage_household: true }, true), null);
});

test('preview targets render the real 1080p, 4:3 and portrait viewports', () => {
  assert.deepEqual(
    KIOSK_PREVIEW_TARGETS.map((target) => [target.width, target.height]),
    [[1920, 1080], [1280, 960], [1080, 1920]],
  );
  for (const target of KIOSK_PREVIEW_TARGETS) {
    assert.ok(Math.abs(target.value - target.width / target.height) < 1e-12, target.label);
    const [ratioWidth, ratioHeight] = target.ratio.split('/').map(Number);
    assert.ok(Math.abs(ratioWidth! / ratioHeight! - target.value) < 1e-12, target.label);
  }
  assert.equal(previewTarget(0).label, '16:9 · 1920 × 1080');
  assert.equal(previewTarget(2).width, 1080);
  assert.equal(previewTarget(2).height, 1920);
  assert.equal(previewTarget(99).width, 1920, 'an unknown index falls back to 1080p');
  assert.equal(previewTarget(null).width, 1920);
});

test('preview scaling lays the iframe out at the target size before shrinking it', () => {
  assert.equal(previewScale(640, 1920), 1 / 3);
  assert.equal(previewScale(360, 1080), 1 / 3);
  assert.equal(previewScale(853, 1280), 853 / 1280);
  assert.equal(previewScale(0, 1920), 0, 'an unmeasured stage cannot scale to a visible iframe');
  assert.equal(previewScale(640, 0), 0);
});

test('the preview iframe is laid out at the target size and scaled into the stage', () => {
  assert.deepEqual(previewFrame(previewTarget(0), 0.5), {
    width: 1920,
    height: 1080,
    transform: 'scale(0.5)',
  });
  assert.deepEqual(previewFrame(previewTarget(2), 0.25), {
    width: 1080,
    height: 1920,
    transform: 'scale(0.25)',
  });
});

test('the preview URL opens the saved page with its display key', () => {
  assert.equal(previewUrl('weather', 'kitchen'), '/?kiosk=1&page=weather&preview=1&display=kitchen');
  assert.equal(previewUrl('weather', null), '/?kiosk=1&page=weather&preview=1');
  assert.equal(
    previewUrl('weather', null, 'child-1'),
    '/?kiosk=1&page=weather&preview=1&profile=child-1',
    'a profile preview shows that profile’s saved pages',
  );
  assert.equal(
    previewUrl('family-calendar', 'display-2'),
    '/?kiosk=1&page=family-calendar&preview=1&display=display-2',
  );
});

test('a cloned display keeps text scaling and the preview carries draft text live', () => {
  const studio = studioWithKitchen();
  studio.textScale = 110;
  studio.strongText = true;
  studio.displays[0]!.textScale = 140;
  studio.displays[0]!.strongText = true;
  const { studio: withCopy, displayId } = addDisplayProfile(studio, 'kitchen');
  const copy = withCopy.displays.find((display) => display.id === displayId)!;
  assert.equal(copy.textScale, 140);
  assert.equal(copy.strongText, true);
  assert.equal(kioskStudioSchema.safeParse(withCopy).success, true);
  copy.textScale = 90;
  copy.strongText = false;
  assert.equal(withCopy.displays[0]!.textScale, 140, 'the source display keeps its own scale');
  assert.equal(withCopy.displays[0]!.strongText, true);

  const draft = { pageScale: 150, strongText: true, widgetScales: [130, 150] };
  const url = previewUrl('calendar', 'kitchen', 'child-1', draft);
  const params = new URL(url, 'http://localhost').searchParams;
  assert.equal(params.get('profile'), 'child-1');
  assert.equal(params.get('textScale'), '150');
  assert.equal(params.get('strongText'), '1');
  assert.equal(params.get('widgetScales'), '130.150');
  assert.deepEqual(parsePreviewText(params), draft);
  assert.deepEqual(parsePreviewText(new URLSearchParams('textScale=150&strongText=0&widgetScales=75.200')), {
    pageScale: 150, strongText: false, widgetScales: [75, 200],
  });
  assert.equal(parsePreviewText(new URLSearchParams('textScale=77')), null, 'invalid preview scale is ignored');
  assert.deepEqual(parsePreviewText(new URLSearchParams('textScale=125&strongText=1&widgetScales=130.bad')), {
    pageScale: 125, strongText: true, widgetScales: [],
  }, 'an invalid panel list falls back to inherited panel scales');
  assert.equal(previewUrl('calendar', 'kitchen', null, null), previewUrl('calendar', 'kitchen'));
});
