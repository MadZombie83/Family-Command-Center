import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUSEHOLD_DEFAULT_DISPLAY,
  KIOSK_LAYOUTS,
  KIOSK_MODULES,
  KIOSK_PAGE_ACCESS,
  KIOSK_PRESETS,
  calendarViewForPage,
  canonicalDisplayVisibility,
  pageDisplaySelection,
  togglePageDisplayVisibility,
  defaultKioskStudio,
  eligiblePages,
  isKioskTextScale,
  kioskPageTextStyle,
  kioskTextPresetName,
  kioskTextScaleLabel,
  kioskTextScaleSchema,
  normalizeKioskTextScale,
  KIOSK_TEXT_PRESETS,
  KIOSK_TEXT_SCALE_MAX,
  KIOSK_TEXT_SCALE_MIN,
  KIOSK_TEXT_SCALE_OPTIONS,
  KIOSK_TEXT_SCALE_STEP,
  kioskStudioForDisplay,
  kioskStudioForProfile,
  kioskStudioForSignedInProfile,
  kioskStudioSchema,
  newProfilePageSet,
  profileCanEditOwn,
  profilePageSet,
  withProfilePageSet,
  layoutSlots,
  moduleAccessAllowed,
  moduleDefinition,
  moduleFits,
  nextPageId,
  nominalRotationSeconds,
  normalizeKioskStudio,
  pageAccessAllowed,
  pageVisibleOnDisplay,
  personalPage,
  pruneDisplayVisibility,
  presetPage,
  suggestedProfilePages,
  rotationPages,
  scheduleAllows,
  uniquePageId,
} from '../shared/kiosk-studio.js';

test('the default studio is the kiosk', () => {
  const studio = defaultKioskStudio();
  assert.equal(studio.enabled, true, 'Studio is the only kiosk setup');
  assert.equal(studio.homePageId, 'overview');
  assert.equal(studio.pages.length, KIOSK_PRESETS.length);
  assert.equal(studio.navigation, 'hybrid');
  assert.equal(kioskStudioSchema.safeParse(studio).success, true);
});

test('the default Home page is the family overview with chores and the calendar', () => {
  const home = defaultKioskStudio().pages.find((page) => page.id === 'overview');
  assert.ok(home);
  assert.equal(home.name, 'Family overview');
  assert.equal(home.layout, 'two-columns');
  assert.deepEqual(home.modules, ['chores', 'calendar']);
  assert.equal(kioskStudioSchema.safeParse(defaultKioskStudio()).success, true);
});

test('an untouched legacy household overview moves to the family overview', () => {
  const studio = normalizeKioskStudio({
    homePageId: 'overview',
    pages: [{
      id: 'overview', name: 'Household overview', preset: 'overview', enabled: true,
      layout: 'two-columns', modules: ['appointments', 'chores'],
    }],
  });
  const home = studio.pages.find((page) => page.id === 'overview');
  assert.ok(home);
  assert.equal(home.name, 'Family overview');
  assert.deepEqual(home.modules, ['chores', 'calendar']);
});

test('named displays keep independent pages and fall back to the household profile', () => {
  const studio = defaultKioskStudio();
  const kitchen = presetPage('kitchen');
  studio.displays.push({
    id: 'kitchen',
    name: 'Kitchen',
    navigation: 'automatic',
    idlePauseSeconds: 15,
    homePageId: kitchen.id,
    pages: [kitchen],
    textScale: 100,
    strongText: false,
  });
  const shown = kioskStudioForDisplay(studio, 'kitchen');
  assert.equal(shown.homePageId, 'kitchen');
  assert.equal(shown.navigation, 'automatic');
  assert.equal(shown.pages.length, 1);
  assert.equal(shown.pages[0].id, 'kitchen');
  assert.equal(studio.pages.length, KIOSK_PRESETS.length, 'the household default is not mutated');
  assert.equal(kioskStudioForDisplay(studio, 'missing').pages.length, KIOSK_PRESETS.length);
  assert.equal(kioskStudioSchema.safeParse(studio).success, true);
});

test('page access and manual-only rules keep the unattended playlist safe', () => {
  const studio = defaultKioskStudio();
  const manual = presetPage('weather', { id: 'manual-weather' });
  manual.manualOnly = true;
  studio.pages.push(manual);
  const restricted = presetPage('calendar', { id: 'restricted-calendar' });
  restricted.requiredAccess = 'view_finances';
  studio.pages.push(restricted);

  const eligible = eligiblePages(studio, {
    date: new Date('2026-12-08T15:00:00Z'),
    timezone: 'UTC',
    financeLocked: true,
    rewardsEnabled: true,
    allowed: (page) => page.requiredAccess !== 'view_finances',
  });
  assert.equal(eligible.some((page) => page.id === 'restricted-calendar'), false);
  assert.deepEqual(rotationPages(eligible).map((page) => page.id).includes('manual-weather'), false);
  assert.equal(eligible.some((page) => page.id === 'manual-weather'), true);
  assert.equal(pageAccessAllowed(restricted, {}), false);
  assert.equal(pageAccessAllowed(restricted, { view_finances: true }), true);
  assert.equal(pageAccessAllowed(manual, undefined), true);
});

test('Home cannot be a restricted or financial page, and normalization repairs it', () => {
  const restricted = defaultKioskStudio();
  restricted.pages[0].requiredAccess = 'manage_household';
  assert.equal(kioskStudioSchema.safeParse(restricted).success, false);
  const repaired = normalizeKioskStudio(restricted);
  assert.equal(repaired.pages[0].requiredAccess, 'any');
  assert.equal(repaired.pages[0].requiresUnlock, false);
  assert.equal(repaired.pages[0].manualOnly, false);
});

test('a profile page set replaces the household pages for that profile only', () => {
  const studio = defaultKioskStudio();
  const kitchen = presetPage('kitchen');
  const next = withProfilePageSet(studio, {
    profileId: 'p-child',
    selfEditable: false,
    navigation: 'manual',
    idlePauseSeconds: 30,
    homePageId: kitchen.id,
    pages: [kitchen],
  });
  assert.equal(profilePageSet(next, 'p-child')?.selfEditable, false);
  const shown = kioskStudioForProfile(next, 'p-child');
  assert.equal(shown.homePageId, 'kitchen');
  assert.equal(shown.navigation, 'manual');
  assert.equal(shown.pages.length, 1);
  assert.equal(next.pages.length, KIOSK_PRESETS.length, 'the household pages do not change');
  assert.equal(kioskStudioForProfile(next, 'p-other').pages.length, KIOSK_PRESETS.length);
  assert.equal(kioskStudioForProfile(next, null).pages.length, KIOSK_PRESETS.length);
  assert.equal(kioskStudioSchema.safeParse(next).success, true);
});

test('a person signed in on a TV gets Kiosk Studio pages, with My day as Home', () => {
  const studio = defaultKioskStudio();
  // No saved pages: the household pages plus a personal Home page.
  const signedIn = kioskStudioForSignedInProfile(studio, 'p-child');
  assert.equal(signedIn.homePageId, 'my-day');
  assert.equal(signedIn.pages[0].id, 'my-day');
  assert.deepEqual(signedIn.pages[0].modules, ['personal']);
  assert.equal(signedIn.pages.length, studio.pages.length + 1, 'the household pages are still there');
  assert.equal(studio.pages.some((page) => page.id === 'my-day'), false, 'the household set is untouched');
  assert.equal(kioskStudioSchema.safeParse(signedIn).success, true);

  // Saved pages win over the household pages.
  const kitchen = presetPage('kitchen', { id: 'my-kitchen' });
  const saved = withProfilePageSet(studio, {
    profileId: 'p-child', navigation: 'manual', idlePauseSeconds: 30,
    homePageId: kitchen.id, pages: [kitchen],
  });
  const own = kioskStudioForSignedInProfile(saved, 'p-child');
  assert.equal(own.homePageId, 'my-kitchen');
  assert.equal(own.pages.length, 1);
  assert.equal(own.navigation, 'manual');

  // Nobody signed in: the household pages stay exactly as they are.
  assert.deepEqual(kioskStudioForSignedInProfile(studio, null), studio);
});

test('self-edit follows the role when a profile page set is first made', () => {
  const studio = defaultKioskStudio();
  assert.equal(newProfilePageSet(studio, 'p1', 'child').selfEditable, false);
  assert.equal(newProfilePageSet(studio, 'p2', 'parent').selfEditable, true);
  const saved = withProfilePageSet(studio, newProfilePageSet(studio, 'p2', 'parent'));
  assert.equal(profileCanEditOwn(saved, 'p2'), true);
  const kept = withProfilePageSet(saved, { ...newProfilePageSet(studio, 'p2'), selfEditable: undefined });
  assert.equal(profileCanEditOwn(kept, 'p2'), true, 'a page update keeps the admin choice');
  assert.equal(profileCanEditOwn(saved, 'p3'), false);
});

test('a profile page set opens on its own My day page', () => {
  const studio = defaultKioskStudio();
  const set = newProfilePageSet(studio, 'p1', 'child');
  assert.equal(set.pages[0].id, 'my-day');
  assert.deepEqual(set.pages[0].modules, ['personal']);
  assert.equal(set.pages[0].enabled, true);
  assert.equal(set.homePageId, 'my-day', 'the profile opens on its own day');
  assert.equal(set.pages.length, studio.pages.length + 1);
  assert.equal(studio.pages.some((page) => page.id === 'my-day'), false, 'the household pages stay as they were');
  assert.equal(kioskStudioSchema.safeParse(withProfilePageSet(studio, set)).success, true);
});

test('a household page set that already has My day is not given a second one', () => {
  const studio = defaultKioskStudio();
  studio.pages.unshift(personalPage());
  studio.homePageId = 'my-day';
  const set = newProfilePageSet(studio, 'p1', 'child');
  assert.equal(set.pages.filter((page) => page.modules.includes('personal')).length, 1);
  assert.equal(set.homePageId, 'my-day');
  assert.equal(suggestedProfilePages()[0].id, 'my-day');
  assert.equal(kioskStudioSchema.safeParse(withProfilePageSet(studio, set)).success, true);
});

test('normalization repairs a stored profile page set', () => {
  const raw = {
    ...defaultKioskStudio(),
    profiles: [
      { profileId: 'p1', selfEditable: 'yes', navigation: 'nonsense', homePageId: 'missing', pages: [] },
      { profileId: 'p1', pages: [] },
      { profileId: '', pages: [] },
    ],
  };
  const fixed = normalizeKioskStudio(raw);
  assert.equal(fixed.profiles.length, 1);
  assert.equal(fixed.profiles[0].profileId, 'p1');
  assert.equal(fixed.profiles[0].selfEditable, false);
  assert.equal(fixed.profiles[0].navigation, 'hybrid');
  assert.equal(fixed.profiles[0].pages.length, fixed.pages.length);
  assert.equal(fixed.profiles[0].homePageId, fixed.pages[0].id);
  assert.equal(kioskStudioSchema.safeParse(fixed).success, true);
});

test('an access-denied Home does not become a bypass fallback', () => {
  const studio = defaultKioskStudio();
  studio.pages = [presetPage('overview', { id: 'restricted-home' })];
  studio.homePageId = 'restricted-home';
  const eligible = eligiblePages(studio, {
    date: new Date('2026-12-08T15:00:00Z'),
    timezone: 'UTC',
    financeLocked: true,
    rewardsEnabled: true,
    allowed: () => false,
  });
  assert.deepEqual(eligible, []);
});

test('a scheduled-out Home does not override the schedule', () => {
  const studio = defaultKioskStudio();
  studio.pages = [studio.pages[0]];
  studio.pages[0].schedule = { days: [1], start: '00:00', end: '23:59' };
  const eligible = eligiblePages(studio, {
    date: new Date('2026-12-08T15:00:00Z'), // Tuesday
    timezone: 'UTC',
    financeLocked: false,
    rewardsEnabled: true,
    allowed: () => true,
  });
  assert.deepEqual(eligible, []);
});

test('normalization keeps display page sets independent', () => {
  const raw = defaultKioskStudio();
  const displayPages = [presetPage('kitchen')];
  displayPages[0].layout = 'full';
  displayPages[0].modules = ['meals'];
  raw.displays = [{
    id: 'kitchen',
    name: 'Kitchen',
    navigation: 'automatic',
    idlePauseSeconds: 20,
    homePageId: 'kitchen',
    pages: displayPages,
    textScale: 100,
    strongText: false,
  }];
  const normalized = normalizeKioskStudio(raw);
  assert.equal(normalized.displays[0].pages.length, 1);
  assert.deepEqual(normalized.displays[0].pages[0].modules, ['meals']);
  assert.equal(normalized.pages.length, KIOSK_PRESETS.length);
});

test('every preset validates and fits its slots', () => {
  for (const preset of KIOSK_PRESETS) {
    const page = presetPage(preset.id);
    const slots = layoutSlots(page.layout);
    assert.equal(page.modules.length, slots.length, preset.id);
    page.modules.forEach((moduleId, index) => {
      if (moduleId) assert.ok(moduleFits(moduleId, slots[index]), `${preset.id}:${moduleId}`);
    });
    // Home has extra safety rules (no finance lock, no restricted access), so
    // check the preset's layout/slots with those Home-only flags relaxed.
    const studio = {
      ...defaultKioskStudio(),
      pages: [{ ...page, enabled: true, requiresUnlock: false, requiredAccess: 'any' as const }],
      homePageId: page.id,
    };
    assert.equal(kioskStudioSchema.safeParse(studio).success, true, preset.id);
  }
});

test('module registry declares a supported size for every layout slot', () => {
  for (const layout of KIOSK_LAYOUTS) {
    for (const slot of layout.slots) {
      assert.ok(KIOSK_MODULES.some((module) => module.sizes.includes(slot)), `${layout.id}:${slot}`);
    }
  }
});

test('schema rejects unsupported modules and wrong slot counts', () => {
  const base = defaultKioskStudio();
  const weatherInBox = {
    ...base,
    pages: base.pages.map((page) =>
      page.id === 'overview' ? { ...page, layout: 'four-panels', modules: ['weather', null, null, null] } : page,
    ),
  };
  const weather = kioskStudioSchema.safeParse(weatherInBox);
  assert.equal(weather.success, false);

  const wrongSlots = {
    ...base,
    pages: base.pages.map((page) => (page.id === 'overview' ? { ...page, modules: ['appointments'] } : page)),
  };
  assert.equal(kioskStudioSchema.safeParse(wrongSlots).success, false);

  const duplicate = {
    ...base,
    pages: base.pages.map((page) =>
      page.id === 'overview' ? { ...page, modules: ['appointments', 'appointments', null, null] } : page,
    ),
  };
  assert.equal(kioskStudioSchema.safeParse(duplicate).success, false);
});

test('schema requires an enabled Home', () => {
  const base = defaultKioskStudio();
  const disabledHome = {
    ...base,
    pages: base.pages.map((page) => (page.id === base.homePageId ? { ...page, enabled: false } : page)),
  };
  assert.equal(kioskStudioSchema.safeParse(disabledHome).success, false);
  assert.equal(kioskStudioSchema.safeParse({ ...base, homePageId: 'missing' }).success, false);
});

test('normalization repairs a hand-edited profile instead of blanking the wall', () => {
  const studio = normalizeKioskStudio({
    enabled: true,
    homePageId: 'missing',
    pages: [
      {
        id: 'overview',
        name: 'Home',
        preset: 'overview',
        enabled: true,
        layout: 'four-panels',
        modules: ['weather', 'weather', 'nonsense', 'bills'],
        dwellSeconds: 4,
      },
      { id: 'overview', name: 'duplicate', layout: 'nope', modules: [] },
    ],
  });
  assert.equal(studio.enabled, true);
  assert.equal(studio.pages.length, 2);
  assert.equal(studio.homePageId, studio.pages[0].id);
  assert.equal(studio.pages[1].id === 'overview', false);
  assert.equal(studio.pages[0].modules[0], null, 'weather does not fit a box slot');
  assert.equal(studio.pages[0].modules[3], 'bills');
  assert.equal(studio.pages[0].dwellSeconds, 10);
  assert.equal(kioskStudioSchema.safeParse(studio).success, true);
});

test('normalization with no stored profile matches the default', () => {
  assert.deepEqual(normalizeKioskStudio(undefined), defaultKioskStudio());
  // Studio is the kiosk, so it is always on, even for an old saved switch.
  assert.equal(normalizeKioskStudio(null).enabled, true);
  assert.equal(normalizeKioskStudio({ enabled: false }).enabled, true);
});

test('schedules handle weekdays, overnight windows and timezones', () => {
  const weekdays = { days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' };
  // Wednesday 2026-12-09 10:00 in New York (15:00 UTC).
  assert.equal(scheduleAllows(weekdays, new Date('2026-12-09T15:00:00Z'), 'America/New_York'), true);
  assert.equal(scheduleAllows(weekdays, new Date('2026-12-09T13:00:00Z'), 'America/New_York'), false, 'before 09:00');
  assert.equal(scheduleAllows(weekdays, new Date('2026-12-12T15:00:00Z'), 'America/New_York'), false, 'Saturday');

  const overnight = { days: [], start: '22:00', end: '06:30' };
  assert.equal(scheduleAllows(overnight, new Date('2026-12-09T03:00:00Z'), 'America/New_York'), true, '22:00 local');
  assert.equal(scheduleAllows(overnight, new Date('2026-12-09T12:00:00Z'), 'America/New_York'), false, '07:00 local');
  assert.equal(scheduleAllows(overnight, new Date('2026-12-09T07:00:00Z'), 'America/New_York'), true, '02:00 local');

  assert.equal(scheduleAllows(null, new Date('2026-12-09T12:00:00Z'), 'America/New_York'), true);
  assert.equal(scheduleAllows({ days: [], start: null, end: null }, new Date(), 'UTC'), true);

  // Daylight saving: 03:30 local on the spring-forward morning.
  const dstWindow = { days: [], start: '02:00', end: '04:00' };
  assert.equal(scheduleAllows(dstWindow, new Date('2026-03-08T07:30:00Z'), 'America/New_York'), true);
});

test('eligible pages skip disabled, out-of-schedule, locked and empty pages', () => {
  const base = defaultKioskStudio();
  const pages = base.pages.map((page) => {
    if (page.id === 'calendar') return { ...page, schedule: { days: [1], start: '09:00', end: '17:00' } };
    if (page.id === 'finances') return { ...page, enabled: true, requiresUnlock: true };
    if (page.id === 'trips') return { ...page, enabled: true, skipWhenEmpty: true };
    return page;
  });
  const studio = { ...base, enabled: true, pages };
  const eligible = eligiblePages(studio, {
    date: new Date('2026-12-09T12:00:00Z'),
    timezone: 'America/New_York',
    financeLocked: true,
    rewardsEnabled: true,
    isEmpty: (page) => page.id === 'trips',
  });
  const ids = eligible.map((page) => page.id);
  assert.ok(!ids.includes('calendar'), 'out of window');
  assert.ok(!ids.includes('finances'), 'locked finance');
  assert.ok(!ids.includes('trips'), 'empty trip');
  assert.ok(ids.includes('overview'));

  const unlocked = eligiblePages(studio, {
    date: new Date('2026-12-07T14:00:00Z'),
    timezone: 'America/New_York',
    financeLocked: false,
    rewardsEnabled: true,
  });
  assert.ok(unlocked.some((page) => page.id === 'calendar'), 'Monday morning is eligible');
  assert.ok(unlocked.some((page) => page.id === 'finances'), 'unlocked finance rotates');
});

test('an empty playlist always falls back to Home', () => {
  const base = defaultKioskStudio();
  const studio = {
    ...base,
    enabled: true,
    pages: base.pages.map((page) => (page.id === 'overview' ? page : { ...page, enabled: false })),
  };
  const eligible = eligiblePages(studio, {
    date: new Date('2026-12-09T12:00:00Z'),
    timezone: 'UTC',
    financeLocked: true,
    rewardsEnabled: false,
  });
  assert.deepEqual(eligible.map((page) => page.id), ['overview']);
});

test('navigation wraps and rotation totals use the active dwell times', () => {
  const pages = [presetPage('overview'), presetPage('calendar'), presetPage('weather')];
  assert.equal(nextPageId(pages, 'overview', 1), 'calendar');
  assert.equal(nextPageId(pages, 'weather', 1), 'overview');
  assert.equal(nextPageId(pages, 'overview', -1), 'weather');
  assert.equal(nextPageId([], 'overview', 1), 'overview');
  assert.equal(nominalRotationSeconds(pages), 60 + 30 + 60);
});

test('page ids are slugged and unique', () => {
  assert.equal(uniquePageId('Family Calendar', ['overview']), 'family-calendar');
  assert.equal(uniquePageId('overview', ['overview']), 'overview-2');
  assert.equal(uniquePageId('overview', ['overview', 'overview-2']), 'overview-3');
});

test('the cookbook is a kiosk page that opens a recipe on the screen', () => {
  const page = presetPage('cookbook');
  assert.deepEqual(page.modules, ['cookbook']);
  assert.equal(page.layout, 'full');
  assert.equal(moduleDefinition('cookbook').label, 'Cookbook');
  assert.equal(moduleFits('cookbook', 'full'), true);
  assert.equal(moduleFits('cookbook', 'box'), false, 'a box is too small to read a method');
  assert.ok(defaultKioskStudio().pages.some((item) => item.id === 'cookbook'), 'the page is in the default set');
  assert.ok(KIOSK_PRESETS.some((preset) => preset.id === 'cookbook'));
});

test('calendar pages keep a month, week or day option through validation, cloning and repair', () => {
  const studio = defaultKioskStudio();
  const calendar = studio.pages.find((page) => page.id === 'calendar')!;
  assert.equal(calendarViewForPage(calendar), 'month');
  assert.equal(calendarViewForPage(presetPage('calendar')), 'month');
  calendar.options = { calendar: { view: 'week' } };
  calendar.visibleOnDisplays = ['kitchen'];
  assert.equal(kioskStudioSchema.safeParse(studio).success, true, 'a week view with a display limit is valid');
  assert.equal(calendarViewForPage(calendar), 'week');

  const profile = withProfilePageSet(studio, {
    ...newProfilePageSet(studio, 'p-viewer'),
    homePageId: 'overview',
    pages: [presetPage('overview'), calendar],
  });
  const copy = profile.profiles[0]!.pages.find((page) => page.id === 'calendar')!;
  assert.equal(calendarViewForPage(copy), 'week');
  assert.deepEqual(copy.visibleOnDisplays, ['kitchen']);
  calendar.options.calendar!.view = 'day';
  calendar.visibleOnDisplays.push('living');
  assert.equal(calendarViewForPage(copy), 'week', 'the clone has its own options');
  assert.deepEqual(copy.visibleOnDisplays, ['kitchen'], 'the clone has its own display list');

  const raw = defaultKioskStudio();
  raw.displays.push({
    id: 'kitchen', name: 'Kitchen', navigation: 'hybrid', idlePauseSeconds: 45,
    homePageId: 'overview', pages: [presetPage('overview')],
    textScale: 100, strongText: false,
  });
  const normalized = normalizeKioskStudio({
    ...raw,
    pages: [
      presetPage('overview'),
      {
        ...presetPage('calendar'),
        options: { calendar: { view: 'year', extra: true }, unknown: true },
        visibleOnDisplays: ['Kitchen', 'kitchen', '../bad', 'gone'],
      },
    ],
  });
  const repaired = normalized.pages.find((page) => page.id === 'calendar')!;
  assert.deepEqual(repaired.options, {}, 'an unknown view falls back to the month default');
  assert.equal(calendarViewForPage(repaired), 'month');
  assert.deepEqual(repaired.visibleOnDisplays, ['kitchen'], 'unknown display ids are removed');
});

test('Home cannot be limited to displays, and normalization clears the limit', () => {
  const studio = defaultKioskStudio();
  studio.pages[0]!.visibleOnDisplays = ['kitchen'];
  assert.equal(kioskStudioSchema.safeParse(studio).success, false);
  assert.deepEqual(normalizeKioskStudio(studio).pages[0]!.visibleOnDisplays, []);
});

test('pages limited to displays stay off other displays while Home stays global', () => {
  const studio = defaultKioskStudio();
  const limited = presetPage('weather', { id: 'kitchen-weather' });
  limited.visibleOnDisplays = ['kitchen'];
  studio.pages.push(limited);
  const base = {
    date: new Date('2026-12-09T12:00:00Z'),
    timezone: 'UTC',
    financeLocked: true,
    rewardsEnabled: true,
  };
  assert.equal(eligiblePages(studio, { ...base, displayId: 'kitchen' }).some((page) => page.id === limited.id), true);
  assert.equal(eligiblePages(studio, { ...base, displayId: 'living' }).some((page) => page.id === limited.id), false);
  assert.equal(eligiblePages(studio, base).some((page) => page.id === limited.id), false);
  assert.equal(eligiblePages(studio, { ...base, displayId: 'living' }).some((page) => page.id === 'overview'), true);
  assert.equal(pageVisibleOnDisplay(presetPage('weather'), null), true);
  assert.equal(pageVisibleOnDisplay(limited, 'kitchen'), true);
  assert.equal(pageVisibleOnDisplay(limited, 'living'), false);

  const withDefault = presetPage('weather', { id: 'default-weather' });
  withDefault.visibleOnDisplays = [HOUSEHOLD_DEFAULT_DISPLAY, 'kitchen'];
  assert.equal(pageVisibleOnDisplay(withDefault, null), true, 'the household default can be selected explicitly');
  assert.equal(pageVisibleOnDisplay(withDefault, 'kitchen'), true);
  assert.equal(pageVisibleOnDisplay(withDefault, 'living'), false);
});

test('display visibility helpers handle the household default and a single display', () => {
  const displays = ['kitchen', 'living'];
  assert.deepEqual(pageDisplaySelection([], displays), ['default', 'kitchen', 'living']);
  assert.deepEqual(togglePageDisplayVisibility([], displays, 'kitchen', false), ['default', 'living']);
  assert.deepEqual(togglePageDisplayVisibility(['default', 'living'], displays, 'default', false), ['living']);
  assert.deepEqual(togglePageDisplayVisibility(['kitchen', 'living'], displays, 'default', true), []);
  assert.deepEqual(togglePageDisplayVisibility(['living'], displays, 'default', true), ['living', 'default']);
  assert.deepEqual(togglePageDisplayVisibility(['default'], ['kitchen'], 'kitchen', true), []);
  assert.deepEqual(togglePageDisplayVisibility([], ['kitchen'], 'default', false), ['kitchen'], 'hide the household default but keep the one display');
  assert.deepEqual(togglePageDisplayVisibility([], ['kitchen'], 'kitchen', false), ['default'], 'keep the household default when hiding the one display');
  assert.deepEqual(togglePageDisplayVisibility(['default'], ['kitchen'], 'default', false), ['default'], 'the last visible screen stays selected');
  assert.deepEqual(canonicalDisplayVisibility(['gone'], displays), [], 'a stale-only list falls back to every screen');
  assert.deepEqual(canonicalDisplayVisibility(['kitchen', 'kitchen'], displays), ['kitchen']);
});

test('removing a display clears visibility ids that no longer exist', () => {
  const studio = defaultKioskStudio();
  studio.displays.push({
    id: 'kitchen', name: 'Kitchen', navigation: 'hybrid', idlePauseSeconds: 45,
    homePageId: 'overview', pages: [presetPage('overview')],
    textScale: 100, strongText: false,
  });
  const limited = presetPage('weather', { id: 'limited-weather' });
  limited.visibleOnDisplays = ['kitchen'];
  studio.pages.push(limited);
  pruneDisplayVisibility(studio);
  assert.deepEqual(limited.visibleOnDisplays, ['kitchen']);
  studio.displays = [];
  pruneDisplayVisibility(studio);
  assert.deepEqual(limited.visibleOnDisplays, [], 'a page keeps working when its only display is deleted');
});

test('text scale options cover 75 to 200 in 5 percent steps with named presets', () => {
  assert.equal(KIOSK_TEXT_SCALE_MIN, 75);
  assert.equal(KIOSK_TEXT_SCALE_MAX, 200);
  assert.equal(KIOSK_TEXT_SCALE_STEP, 5);
  assert.equal(KIOSK_TEXT_SCALE_OPTIONS.length, 26);
  assert.equal(KIOSK_TEXT_SCALE_OPTIONS[0], 75);
  assert.equal(KIOSK_TEXT_SCALE_OPTIONS.at(-1), 200);
  for (const scale of KIOSK_TEXT_SCALE_OPTIONS) {
    assert.equal(scale % 5, 0);
    assert.equal(isKioskTextScale(scale), true);
  }
  assert.deepEqual(KIOSK_TEXT_PRESETS.map((preset) => [preset.name, preset.scale]), [
    ['Standard', 100],
    ['Comfortable', 110],
    ['Across the Room', 130],
    ['Extra Large', 150],
  ]);
  assert.equal(kioskTextPresetName(130), 'Across the Room');
  assert.equal(kioskTextPresetName(125), null);
  assert.equal(kioskTextScaleLabel(100), 'Standard · 100%');
  assert.equal(kioskTextScaleLabel(125), '125%');
  for (const invalid of [70, 77, 100.5, 205, Number.NaN, '100', null]) {
    assert.equal(isKioskTextScale(invalid), false, `${String(invalid)} is outside the steps`);
  }
  assert.equal(kioskTextScaleSchema.safeParse(75).success, true);
  assert.equal(kioskTextScaleSchema.safeParse(200).success, true);
  assert.equal(kioskTextScaleSchema.safeParse(73).success, false);
  assert.equal(kioskTextScaleSchema.safeParse(202).success, false);
  assert.equal(kioskTextScaleSchema.safeParse(103).success, false);
  assert.equal(normalizeKioskTextScale(72), 75);
  assert.equal(normalizeKioskTextScale(203), 200);
  assert.equal(normalizeKioskTextScale(133), 135);
  assert.equal(normalizeKioskTextScale(132), 130);
  assert.equal(normalizeKioskTextScale('broken', 110), 110);
  assert.equal(normalizeKioskTextScale(Number.NaN, 90), 90);
});

test('display, slide and panel text scaling inherit in order and stay independent', () => {
  const studio = defaultKioskStudio();
  studio.textScale = 130;
  studio.strongText = true;
  const page = presetPage('overview');
  const slots = layoutSlots(page.layout).length;
  assert.equal(page.textScale, null);
  assert.equal(page.strongText, null);

  const inherited = kioskPageTextStyle(studio, page);
  assert.equal(inherited.pageScale, 130);
  assert.equal(inherited.strongText, true);
  assert.deepEqual(inherited.widgetScales, Array(slots).fill(130));

  page.textScale = 90;
  page.strongText = false;
  page.moduleTextScales = Array.from({ length: slots }, (_, index) =>
    index === 0 ? 150 : index === 1 && slots > 1 ? 75 : null);
  const overridden = kioskPageTextStyle(studio, page);
  assert.equal(overridden.pageScale, 90);
  assert.equal(overridden.strongText, false);
  assert.equal(overridden.widgetScales[0], 150);
  if (slots > 1) assert.equal(overridden.widgetScales[1], 75);
  for (let index = 2; index < slots; index += 1) {
    assert.equal(overridden.widgetScales[index], 90, 'empty panel overrides inherit the slide');
  }

  const plain = kioskPageTextStyle({}, { ...page, textScale: null, strongText: null, moduleTextScales: [] });
  assert.equal(plain.pageScale, 100);
  assert.equal(plain.strongText, false);
  assert.deepEqual(plain.widgetScales, Array(slots).fill(100));

  const raw = defaultKioskStudio();
  raw.textScale = 133;
  raw.strongText = true;
  raw.displays = [
    {
      id: 'kitchen', name: 'Kitchen', navigation: 'manual', idlePauseSeconds: 15,
      homePageId: 'overview', pages: [presetPage('overview')],
      textScale: undefined as unknown as number, strongText: undefined as unknown as boolean,
    },
    {
      id: 'living', name: 'Living Room', navigation: 'hybrid', idlePauseSeconds: 45,
      homePageId: 'overview', pages: [presetPage('overview')],
      textScale: 80, strongText: false,
    },
  ];
  raw.pages[0]!.textScale = 133;
  raw.pages[0]!.strongText = 'invalid' as unknown as boolean;
  raw.pages[0]!.moduleTextScales = [133, 'bad', 77] as unknown as number[];
  const normalized = normalizeKioskStudio(raw);
  assert.equal(normalized.textScale, 135, 'household scale snaps to a 5% step');
  assert.equal(normalized.strongText, true);
  assert.equal(normalized.pages[0]!.textScale, null, 'an invalid slide scale falls back to inherit');
  assert.equal(normalized.pages[0]!.strongText, null);
  assert.ok(normalized.pages[0]!.moduleTextScales.every((scale) => scale === null), 'invalid panel scales inherit');
  const kitchen = normalized.displays.find((display) => display.id === 'kitchen')!;
  const living = normalized.displays.find((display) => display.id === 'living')!;
  assert.equal(kitchen.textScale, 135, 'a display without its own value inherits the household default');
  assert.equal(kitchen.strongText, true);
  assert.equal(living.textScale, 80, 'each display keeps its own value');
  assert.equal(living.strongText, false);
  assert.equal(kioskStudioForDisplay(normalized, 'kitchen').textScale, 135);
  assert.equal(kioskStudioForDisplay(normalized, 'kitchen').strongText, true);
  assert.equal(kioskStudioForDisplay(normalized, 'living').textScale, 80);
  assert.equal(kioskStudioForDisplay(normalized, 'living').strongText, false);
  assert.equal(kioskStudioForDisplay(normalized, null).textScale, 135);

  const valid = normalizeKioskStudio({
    ...normalized,
    pages: normalized.pages.map((item, index) => index === 0
      ? { ...item, textScale: 150, strongText: true, moduleTextScales: Array.from({ length: layoutSlots(item.layout).length }, (_, slot) => slot === 0 ? 175 : null) }
      : item),
  });
  assert.equal(valid.pages[0]!.textScale, 150);
  assert.equal(valid.pages[0]!.strongText, true);
  assert.equal(valid.pages[0]!.moduleTextScales[0], 175);
  assert.equal(kioskStudioSchema.safeParse(valid).success, true);
  const badSchema = structuredClone(valid);
  badSchema.displays[1]!.textScale = 133;
  assert.equal(kioskStudioSchema.safeParse(badSchema).success, false, 'schema rejects non-step display scales');
  const badPage = structuredClone(valid);
  badPage.pages[0]!.textScale = 205;
  assert.equal(kioskStudioSchema.safeParse(badPage).success, false, 'schema rejects out-of-range slide scales');
  const badWidget = structuredClone(valid);
  badWidget.pages[0]!.moduleTextScales[0] = 78;
  assert.equal(kioskStudioSchema.safeParse(badWidget).success, false, 'schema rejects non-step panel scales');
});

test('every module declares sizes, access policy and interaction capability', () => {
  for (const module of KIOSK_MODULES) {
    assert.ok(module.sizes.length > 0, `${module.id} has supported sizes`);
    assert.ok(KIOSK_PAGE_ACCESS.includes(module.access), `${module.id} declares a known access policy`);
    assert.ok(module.interaction === 'read-only' || module.interaction === 'actions', `${module.id} declares interaction`);
  }
  assert.equal(moduleDefinition('cookbook').access, 'view_recipes');
  assert.equal(moduleDefinition('bills').access, 'view_finances');
  assert.equal(moduleDefinition('calendar').interaction, 'read-only');
  assert.equal(moduleDefinition('meals').interaction, 'actions');
  assert.equal(moduleDefinition('meals').access, 'view_recipes');
  assert.equal(moduleDefinition('recipe').access, 'view_recipes');
  assert.equal(moduleAccessAllowed('cookbook', undefined), false);
  assert.equal(moduleAccessAllowed('cookbook', { view_recipes: true }), true);
  assert.equal(moduleAccessAllowed('recipe', { view_recipes: false }), false);
  assert.equal(moduleAccessAllowed('recipe', { view_recipes: true }), true);
  assert.equal(moduleAccessAllowed('bills', { view_finances: false }), false);
  assert.equal(moduleAccessAllowed('calendar', undefined), true);
});
