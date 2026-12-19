import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MODULE_IDS,
  MODULES,
  activeDependents,
  availableModules,
  defaultModuleState,
  defaultModuleVisibility,
  disableWithDependents,
  enableWithDependencies,
  filterKioskPagesByModules,
  hiddenModulesFor,
  isKioskModuleAvailable,
  isModuleActive,
  isModuleAvailable,
  kioskPageHasAvailableModule,
  moduleFeatureFlags,
  moduleForApiPath,
  moduleForKioskModule,
  moduleStateFromActive,
  moveModule,
  normalizeModuleState,
  normalizeModuleVisibility,
  setModuleHidden,
  visibleNavigationModules,
  type ModuleId,
  type ModuleSettingsLike,
  type ModuleState,
  type ModuleVisibility,
} from '../shared/modules.js';
import { KIOSK_MODULES, type KioskPage } from '../shared/kiosk-studio.js';

function stateWith(active: ModuleId[], inactive = MODULE_IDS.filter((id) => !active.includes(id))): ModuleState {
  return normalizeModuleState({ version: 1, active, inactive });
}

test('default module state includes every registered module once and keeps defaults active', () => {
  const state = defaultModuleState();
  const all = [...state.active, ...state.inactive];
  assert.equal(all.length, MODULE_IDS.length);
  assert.deepEqual(new Set(all), new Set(MODULE_IDS));
  for (const id of MODULE_IDS) assert.equal(state.active.includes(id), MODULES.find((m) => m.id === id)?.defaultActive);
  assert.deepEqual(defaultModuleVisibility(), { version: 1, profiles: {}, displays: {} });
});

test('normalization drops unknown and duplicate ids and automatically adds missing registered modules', () => {
  const fullWithoutWeather = MODULE_IDS.filter((id) => id !== 'weather');
  const withMissing = normalizeModuleState({
    version: 1,
    active: ['calendar'],
    inactive: fullWithoutWeather.filter((id) => id !== 'calendar'),
  });
  assert.deepEqual(withMissing.active, ['calendar', 'weather'], 'a new or missing default module is added automatically');

  const noisy = normalizeModuleState({
    version: 1,
    active: ['calendar', 'calendar', 'not-a-module' as ModuleId],
    inactive: MODULE_IDS.filter((id) => id !== 'calendar'),
  });
  assert.deepEqual(noisy.active, ['calendar']);
  assert.equal(noisy.inactive.length, MODULE_IDS.length - 1);
  assert.equal(new Set([...noisy.active, ...noisy.inactive]).size, MODULE_IDS.length);
});

test('a module cannot be active without its dependencies, and the legacy rewards flag folds into modules', () => {
  const state = stateWith(['calendar', 'groceries', 'meals']);
  assert.equal(state.active.includes('meals'), true);

  const broken = normalizeModuleState({
    version: 1,
    active: ['rewards', 'calendar'],
    inactive: MODULE_IDS.filter((id) => id !== 'rewards' && id !== 'calendar'),
  });
  assert.equal(broken.active.includes('rewards'), false);
  assert.equal(broken.inactive.includes('rewards'), true);

  const legacyOff = normalizeModuleState(undefined, { legacyRewardsEnabled: false });
  assert.equal(legacyOff.active.includes('rewards'), false);
  assert.equal(legacyOff.inactive.includes('rewards'), true);
  assert.equal(moduleFeatureFlags(legacyOff).rewardsEnabled, false);
  assert.equal(legacyOff.active.includes('chores'), true, 'turning rewards off does not turn chores off');

  const legacyOn = normalizeModuleState(undefined, { legacyRewardsEnabled: true });
  assert.equal(legacyOn.active.includes('rewards'), true);
});

test('moduleStateFromActive preserves the active order and deactivates everything else', () => {
  const state = moduleStateFromActive(['calendar', 'trips', 'chores', 'groceries', 'meals']);
  assert.deepEqual(state.active, ['calendar', 'trips', 'chores', 'groceries', 'meals']);
  assert.equal(state.active.includes('weather'), false);
  assert.equal(new Set([...state.active, ...state.inactive]).size, MODULE_IDS.length);

  const dependencyAdded = moduleStateFromActive(['calendar', 'rewards']);
  assert.deepEqual(dependencyAdded.active, ['calendar', 'chores', 'rewards']);
});

test('moving modules changes order or section without losing modules', () => {
  const state = stateWith(['calendar', 'chores', 'groceries']);
  const moved = moveModule(state, 'calendar', 'active', 2);
  assert.deepEqual(moved.active, ['chores', 'groceries', 'calendar']);
  const disabled = moveModule(moved, 'groceries', 'inactive', 0);
  assert.deepEqual(disabled.active, ['chores', 'calendar']);
  assert.equal(disabled.inactive[0], 'groceries');
  assert.equal(new Set([...disabled.active, ...disabled.inactive]).size, MODULE_IDS.length);
});

test('dependency helpers warn about dependents and enable missing dependencies', () => {
  const all = defaultModuleState();
  assert.deepEqual(activeDependents(all, 'groceries').map((m) => m.id), ['meals', 'pantry']);
  assert.deepEqual(activeDependents(all, 'chores').map((m) => m.id), ['rewards']);
  assert.deepEqual(activeDependents(all, 'cookbook').map((m) => m.id), ['dishweaver']);

  const off = stateWith(['calendar', 'chores', 'rewards']);
  const enabledMeals = enableWithDependencies(off, 'meals', 0);
  assert.deepEqual(enabledMeals.enabled.map((m) => m.id), ['groceries', 'meals']);
  assert.deepEqual(enabledMeals.state.active, ['groceries', 'meals', 'calendar', 'chores', 'rewards']);

  const disabled = disableWithDependents(all, 'chores', 0);
  assert.deepEqual(disabled.disabled.map((m) => m.id), ['chores', 'rewards']);
  assert.equal(disabled.state.active.includes('chores'), false);
  assert.equal(disabled.state.active.includes('rewards'), false);
  assert.equal(disabled.state.inactive.slice(0, 2).join(','), 'chores,rewards');
});

test('visibility is separate per profile and display and only hides available modules', () => {
  const state = defaultModuleState();
  let visibility: ModuleVisibility = setModuleHidden(defaultModuleVisibility(), 'profiles', 'kid-1', 'calendar', true);
  visibility = setModuleHidden(visibility, 'displays', 'kitchen', 'weather', true);
  visibility = setModuleHidden(visibility, 'profiles', 'kid-1', 'calendar', true);
  visibility = setModuleHidden(visibility, 'profiles', 'kid-1', 'weather', true);
  visibility = setModuleHidden(visibility, 'profiles', 'kid-1', 'not-real' as ModuleId, true);
  const source: ModuleSettingsLike = { modules: state, moduleVisibility: visibility, rewardsEnabled: true };

  assert.deepEqual([...hiddenModulesFor(source, { profileId: 'kid-1' })].sort(), ['calendar', 'weather']);
  assert.deepEqual([...hiddenModulesFor(source, { displayId: 'kitchen' })], ['weather']);
  assert.deepEqual(
    [...hiddenModulesFor(source, { profileId: 'kid-1', displayId: 'kitchen' })].sort(),
    ['calendar', 'weather'],
  );
  assert.equal(isModuleAvailable(source, 'calendar', { profileId: 'kid-1' }), false);
  assert.equal(isModuleAvailable(source, 'calendar', { profileId: 'kid-2' }), true);
  assert.equal(isModuleAvailable(source, 'weather', { profileId: 'kid-1' }), false);
  assert.equal(isModuleAvailable(source, 'chores', { profileId: 'kid-1' }), true);

  const activeOnly = stateWith(['calendar', 'chores']);
  const activeSource: ModuleSettingsLike = { modules: activeOnly, moduleVisibility: visibility, rewardsEnabled: true };
  assert.equal(isModuleAvailable(activeSource, 'groceries'), false, 'household activation still applies');
  assert.equal(isModuleActive({ modules: activeOnly, rewardsEnabled: true }, 'groceries'), false);

  const unhidden = setModuleHidden(visibility, 'profiles', 'kid-1', 'calendar', false);
  assert.equal(Object.prototype.hasOwnProperty.call(unhidden.profiles, 'kid-1'), true);
  const cleared = setModuleHidden(unhidden, 'profiles', 'kid-1', 'weather', false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleared.profiles, 'kid-1'), false);
  assert.deepEqual(normalizeModuleVisibility({ profiles: { bad: ['nope' as ModuleId, 'calendar', 'calendar'] } }), {
    version: 1,
    profiles: { bad: ['calendar'] },
    displays: {},
  });
});

test('active tile order determines navigation order and respects visibility', () => {
  const state = stateWith(['trips', 'calendar', 'groceries', 'chores', 'rewards', 'messages']);
  const source: ModuleSettingsLike = { modules: state, moduleVisibility: { version: 1, profiles: { kid: ['calendar'] }, displays: {} }, rewardsEnabled: true };
  assert.deepEqual(
    visibleNavigationModules(source).map(({ nav }) => nav.to),
    ['/trips', '/calendar', '/groceries', '/chores', '/messages'],
  );
  assert.deepEqual(
    availableModules(source).map((module) => module.id),
    ['trips', 'calendar', 'groceries', 'chores', 'rewards', 'messages'],
  );
  assert.deepEqual(
    visibleNavigationModules(source, { profileId: 'kid' }).map(({ nav }) => nav.to),
    ['/trips', '/groceries', '/chores', '/messages'],
  );

  const reordered = moveModule(state, 'messages', 'active', 0);
  assert.equal(visibleNavigationModules({ modules: reordered, rewardsEnabled: true })[0].nav.to, '/messages');
});

test('API ownership uses the longest matching module prefix', () => {
  assert.equal(moduleForApiPath('/api/events?from=2026-01-01')?.id, 'calendar');
  assert.equal(moduleForApiPath('/api/calendar/feeds')?.id, 'calendar');
  assert.equal(moduleForApiPath('/api/chores/42')?.id, 'chores');
  assert.equal(moduleForApiPath('/api/assignments/1/status')?.id, 'chores');
  assert.equal(moduleForApiPath('/api/budgets')?.id, 'finances');
  assert.equal(moduleForApiPath('/api/meals?week=2026-01-01')?.id, 'meals');
  assert.equal(moduleForApiPath('/api/meal-ingredients/preview')?.id, 'meals');
  assert.equal(moduleForApiPath('/api/recipes')?.id, 'cookbook');
  assert.equal(moduleForApiPath('/api/recipes/reelcipe/preview')?.id, 'dishweaver');
  assert.equal(moduleForApiPath('/api/reelcipe/state')?.id, 'dishweaver');
  assert.equal(moduleForApiPath('/api/app-links/reelcipe/pair')?.id, 'dishweaver');
  assert.equal(moduleForApiPath('/api/app-links')?.id, 'dishweaver');
  assert.equal(moduleForApiPath('/api/app-links/links/1')?.id, 'dishweaver');
  assert.equal(moduleForApiPath('/api/settings'), null);
  assert.equal(moduleForApiPath('/api/dashboard'), null);
  assert.equal(moduleForApiPath('/api/weather'), null, 'weather settings stay reachable');
  assert.equal(moduleForApiPath('/api/eventsomething'), null, 'prefix matches respect path boundaries');
});

test('kiosk helpers remove unavailable modules from pages without rewriting saved pages', () => {
  assert.equal(moduleForKioskModule('appointments'), 'calendar');
  assert.equal(moduleForKioskModule('inventory'), 'pantry');
  assert.equal(moduleForKioskModule('goals'), 'rewards');
  assert.equal(moduleForKioskModule('recipe'), 'meals');
  assert.equal(moduleForKioskModule('clock'), null);
  // Every Kiosk Studio panel except the always-on clock has a registry owner.
  for (const kioskModule of KIOSK_MODULES) {
    if (kioskModule.id === 'clock') continue;
    assert.ok(moduleForKioskModule(kioskModule.id), `no module owner for kiosk panel ${kioskModule.id}`);
  }

  const state = stateWith(['calendar', 'chores', 'groceries', 'weather']);
  const source: ModuleSettingsLike = {
    modules: state,
    moduleVisibility: { version: 1, profiles: { kid: ['calendar'] }, displays: { kitchen: ['weather'] } },
    rewardsEnabled: false,
  };
  assert.equal(isKioskModuleAvailable('appointments', source, { profileId: 'kid' }), false);
  assert.equal(isKioskModuleAvailable('appointments', source, { profileId: 'other' }), true);
  assert.equal(isKioskModuleAvailable('goals', source), false);
  assert.equal(isKioskModuleAvailable('clock', source, { profileId: 'kid' }), true);
  assert.equal(isKioskModuleAvailable('weather', source, { displayId: 'kitchen' }), false);

  const pages = [
    { id: 'one', name: 'One', modules: ['calendar', 'chores'] },
    { id: 'two', name: 'Two', modules: ['weather'] },
    { id: 'three', name: 'Clock', modules: ['clock'] },
  ] as unknown as KioskPage[];
  const filtered = filterKioskPagesByModules(pages, source, { profileId: 'kid', displayId: 'kitchen' });
  assert.deepEqual(filtered[0].modules, [null, 'chores']);
  assert.deepEqual(filtered[1].modules, [null]);
  assert.deepEqual(filtered[2].modules, ['clock']);
  assert.deepEqual(pages[0].modules, ['calendar', 'chores'], 'the saved page is not mutated');
  assert.equal(kioskPageHasAvailableModule(pages[0], source, { profileId: 'other' }), true);
  assert.equal(kioskPageHasAvailableModule(pages[0], source, { profileId: 'kid' }), true, 'chores is still available');
  assert.equal(kioskPageHasAvailableModule(pages[1], source, { displayId: 'kitchen' }), false);
  assert.equal(kioskPageHasAvailableModule({ id: 'empty', name: 'Empty', modules: [null] } as unknown as KioskPage, source), true);
});
