import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KIOSK_LAYOUTS,
  KIOSK_MODULES,
  KIOSK_PRESETS,
  defaultKioskStudio,
  eligiblePages,
  kioskStudioForDisplay,
  kioskStudioForProfile,
  kioskStudioForSignedInProfile,
  kioskStudioSchema,
  newProfilePageSet,
  profileCanEditOwn,
  profilePageSet,
  withProfilePageSet,
  layoutSlots,
  moduleDefinition,
  moduleFits,
  nextPageId,
  nominalRotationSeconds,
  normalizeKioskStudio,
  overviewFromPanels,
  pageAccessAllowed,
  personalPage,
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

test('overview migration retains the configured panels and adds no bills', () => {
  const two = overviewFromPanels(['calendar', 'chores']);
  assert.equal(two.layout, 'two-columns');
  assert.deepEqual(two.modules, ['appointments', 'chores']);

  const all = overviewFromPanels(['calendar', 'chores', 'groceries', 'trips']);
  assert.equal(all.layout, 'four-panels');
  assert.deepEqual(all.modules, ['appointments', 'chores', 'groceries', 'trips']);

  const one = overviewFromPanels(['groceries']);
  assert.equal(one.layout, 'full');
  assert.deepEqual(one.modules, ['groceries']);
});

test('the default Home page shows the calendar and chores', () => {
  const home = defaultKioskStudio().pages.find((page) => page.id === 'overview');
  assert.ok(home);
  assert.equal(home.layout, 'two-columns');
  assert.deepEqual(home.modules, ['appointments', 'chores']);
  assert.equal(kioskStudioSchema.safeParse(defaultKioskStudio()).success, true);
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
