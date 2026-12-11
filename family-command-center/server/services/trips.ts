import { all, bool, get, jsonArray, run, tx } from '../db.js';
import type {
  Trip,
  TripItineraryItem,
  TripPackingItem,
  TripTask,
} from '../../shared/types.js';
import { newId } from '../lib/ids.js';
import { nowIso } from '../lib/time.js';

export interface TripRow {
  id: string;
  household_id: string;
  title: string;
  destination: string;
  start_date: string;
  end_date: string;
  notes: string | null;
  budget_cents: number;
  cover: string | null;
  participant_ids: string;
  status: Trip['status'];
  created_at: string;
  updated_at: string;
  version: number;
}

export function toTrip(row: TripRow): Trip {
  return {
    id: row.id,
    title: row.title,
    destination: row.destination,
    startDate: row.start_date,
    endDate: row.end_date,
    notes: row.notes,
    budgetCents: row.budget_cents,
    cover: row.cover,
    participantIds: jsonArray(row.participant_ids),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

export function listTrips(): Trip[] {
  return all<TripRow>('SELECT * FROM trips ORDER BY start_date').map(toTrip);
}

export function getTrip(id: string): Trip | undefined {
  const row = get<TripRow>('SELECT * FROM trips WHERE id = ?', id);
  return row ? toTrip(row) : undefined;
}

export function itineraryFor(tripId: string): TripItineraryItem[] {
  return all<{
    id: string;
    trip_id: string;
    date: string;
    time: string | null;
    title: string;
    notes: string | null;
    is_reservation: number;
    confirmation: string | null;
    cost_cents: number;
    budget_category: string;
    version: number;
  }>('SELECT * FROM trip_itinerary WHERE trip_id = ? ORDER BY date, COALESCE(time, \'\')', tripId).map((row) => ({
    id: row.id,
    tripId: row.trip_id,
    date: row.date,
    time: row.time,
    title: row.title,
    notes: row.notes,
    isReservation: bool(row.is_reservation),
    confirmation: row.confirmation,
    costCents: row.cost_cents,
    budgetCategory: row.budget_category,
    version: row.version,
  }));
}

export function packingFor(tripId: string): TripPackingItem[] {
  return all<{
    id: string;
    trip_id: string;
    name: string;
    category: string;
    quantity: string | null;
    need_to_buy: number;
    assigned_to: string | null;
    packed: number;
    notes: string | null;
    grocery_item_id: string | null;
    chore_assignment_id: string | null;
    version: number;
  }>('SELECT * FROM trip_packing WHERE trip_id = ? ORDER BY category, name', tripId).map((row) => ({
    id: row.id,
    tripId: row.trip_id,
    name: row.name,
    category: row.category,
    quantity: row.quantity,
    needToBuy: bool(row.need_to_buy),
    assignedTo: row.assigned_to,
    packed: bool(row.packed),
    notes: row.notes,
    groceryItemId: row.grocery_item_id,
    choreAssignmentId: row.chore_assignment_id,
    version: row.version,
  }));
}

export function tasksFor(tripId: string): TripTask[] {
  return all<{
    id: string;
    trip_id: string;
    title: string;
    assigned_to: string | null;
    done: number;
    version: number;
  }>('SELECT * FROM trip_tasks WHERE trip_id = ? ORDER BY done, title', tripId).map((row) => ({
    id: row.id,
    tripId: row.trip_id,
    title: row.title,
    assignedTo: row.assigned_to,
    done: bool(row.done),
    version: row.version,
  }));
}

export interface TripMeal {
  id: string;
  date: string;
  mealType: string;
  title: string;
  assignedTo: string | null;
}

export function mealsFor(tripId: string): TripMeal[] {
  return all<{
    id: string;
    date: string;
    meal_type: string;
    title: string;
    assigned_to: string | null;
  }>('SELECT * FROM trip_meals WHERE trip_id = ? ORDER BY date, meal_type', tripId).map((row) => ({
    id: row.id,
    date: row.date,
    mealType: row.meal_type,
    title: row.title,
    assignedTo: row.assigned_to,
  }));
}

export interface TripBudgetLine {
  category: string;
  amountCents: number;
}

export interface TripDetail {
  trip: Trip;
  itinerary: TripItineraryItem[];
  packing: TripPackingItem[];
  tasks: TripTask[];
  meals: TripMeal[];
  budget: { plannedCents: number; limitCents: number; lines: TripBudgetLine[] };
  packingStats: {
    total: number;
    packed: number;
    needToBuy: number;
    percent: number;
    byCategory: { category: string; total: number; packed: number }[];
    byPerson: { profileId: string; total: number; packed: number }[];
  };
  reservations: { total: number; confirmed: number };
  days: number;
}

export function tripDetail(id: string): TripDetail | null {
  const trip = getTrip(id);
  if (!trip) return null;
  const itinerary = itineraryFor(id);
  const packing = packingFor(id);
  const packingTotal = packing.length;
  const packed = packing.filter((p) => p.packed).length;
  const catMap = new Map<string, { total: number; packed: number }>();
  const personMap = new Map<string, { total: number; packed: number }>();
  for (const item of packing) {
    const cat = catMap.get(item.category) ?? { total: 0, packed: 0 };
    cat.total += 1;
    if (item.packed) cat.packed += 1;
    catMap.set(item.category, cat);
    if (item.assignedTo) {
      const person = personMap.get(item.assignedTo) ?? { total: 0, packed: 0 };
      person.total += 1;
      if (item.packed) person.packed += 1;
      personMap.set(item.assignedTo, person);
    }
  }
  const budgetMap = new Map<string, number>();
  for (const item of itinerary) {
    if (item.costCents > 0) {
      budgetMap.set(item.budgetCategory, (budgetMap.get(item.budgetCategory) ?? 0) + item.costCents);
    }
  }
  const expeditions = all<{ category: string; total: number }>(
    'SELECT category, SUM(amount_cents) AS total FROM expenses WHERE trip_id = ? GROUP BY category',
    id,
  );
  for (const row of expeditions) {
    budgetMap.set(row.category, (budgetMap.get(row.category) ?? 0) + row.total);
  }
  const days =
    Math.round(
      (Date.parse(`${trip.endDate}T00:00:00Z`) - Date.parse(`${trip.startDate}T00:00:00Z`)) / 86_400_000,
    ) + 1;
  const reservations = itinerary.filter((i) => i.isReservation);
  return {
    trip,
    itinerary,
    packing,
    tasks: tasksFor(id),
    meals: mealsFor(id),
    budget: {
      plannedCents: Array.from(budgetMap.values()).reduce((a, b) => a + b, 0),
      limitCents: trip.budgetCents,
      lines: Array.from(budgetMap.entries())
        .map(([category, amountCents]) => ({ category, amountCents }))
        .sort((a, b) => b.amountCents - a.amountCents),
    },
    packingStats: {
      total: packingTotal,
      packed,
      needToBuy: packing.filter((p) => p.needToBuy).length,
      percent: packingTotal === 0 ? 0 : Math.round((packed / packingTotal) * 100),
      byCategory: Array.from(catMap.entries()).map(([category, v]) => ({ category, ...v })),
      byPerson: Array.from(personMap.entries()).map(([profileId, v]) => ({ profileId, ...v })),
    },
    reservations: { total: reservations.length, confirmed: reservations.length },
    days,
  };
}

/**
 * Keep the household calendar in step with a trip: one all-day event per trip,
 * updated in place so the trip dates are never duplicated on the calendar.
 */
export function syncTripEvent(trip: Trip, tz: string): void {
  const existing = get<{ id: string }>('SELECT id FROM events WHERE trip_id = ?', trip.id);
  const now = nowIso();
  const start = `${trip.startDate}T00:00:00.000Z`;
  const end = `${trip.endDate}T23:59:00.000Z`;
  let eventId = existing?.id;
  if (!eventId) {
    eventId = newId('evt');
    run(
      `INSERT INTO events (id, household_id, title, description, location, starts_at, ends_at, all_day, category,
        created_by, recurrence, series_id, status, invitees, reminders, trip_id, created_at, updated_at, version)
       VALUES (?, (SELECT id FROM household LIMIT 1), ?, ?, ?, ?, ?, 1, 'family', ?, NULL, ?, 'confirmed', '[]', '[1440]', ?, ?, ?, 1)`,
      eventId,
      trip.title,
      trip.notes,
      trip.destination,
      start,
      end,
      trip.participantIds[0] ?? '',
      eventId,
      trip.id,
      now,
      now,
    );
  } else {
    run(
      `UPDATE events SET title = ?, description = ?, location = ?, starts_at = ?, ends_at = ?, updated_at = ?,
        version = version + 1 WHERE id = ?`,
      trip.title,
      trip.notes,
      trip.destination,
      start,
      end,
      now,
      eventId,
    );
    run('DELETE FROM event_participants WHERE event_id = ?', eventId);
  }
  for (const profileId of trip.participantIds) {
    run('INSERT OR IGNORE INTO event_participants (event_id, profile_id) VALUES (?, ?)', eventId, profileId);
  }
}

export const CAMPING_TEMPLATE_ITEMS: { category: string; name: string; quantity?: string }[] = [
  { category: 'Shelter', name: 'Tent', quantity: '1' },
  { category: 'Shelter', name: 'Tent stakes and mallet' },
  { category: 'Shelter', name: 'Tarp and rope' },
  { category: 'Sleeping', name: 'Sleeping bags' },
  { category: 'Sleeping', name: 'Sleeping pads' },
  { category: 'Sleeping', name: 'Pillows' },
  { category: 'Cooking', name: 'Camp stove' },
  { category: 'Cooking', name: 'Propane canisters' },
  { category: 'Cooking', name: 'Cook set and utensils' },
  { category: 'Cooking', name: 'Cooler' },
  { category: 'Food & Water', name: 'Drinking water', quantity: '4 gal' },
  { category: 'Food & Water', name: 'Paper plates' },
  { category: 'Food & Water', name: 'Coffee and filters' },
  { category: 'Clothing', name: 'Warm layers' },
  { category: 'Clothing', name: 'Rain jackets' },
  { category: 'Clothing', name: 'Hiking shoes' },
  { category: 'Hygiene', name: 'Toothbrushes and toothpaste' },
  { category: 'Hygiene', name: 'Sunscreen' },
  { category: 'Hygiene', name: 'Bug spray' },
  { category: 'First Aid', name: 'First aid kit' },
  { category: 'First Aid', name: 'Prescription medications' },
  { category: 'Pets', name: 'Pet food and bowls' },
  { category: 'Electronics', name: 'Flashlights' },
  { category: 'Electronics', name: 'Batteries', quantity: '1 pack' },
  { category: 'Electronics', name: 'Power bank' },
  { category: 'Miscellaneous', name: 'Trash bags' },
  { category: 'Miscellaneous', name: 'Firewood' },
  { category: 'Miscellaneous', name: 'Matches and fire starter' },
];

export function ensureTemplates(householdId: string): void {
  const count = get<{ c: number }>('SELECT COUNT(*) AS c FROM packing_templates');
  if ((count?.c ?? 0) > 0) return;
  tx(() => {
    const generic = [
      { category: 'Clothing', name: 'Underwear and socks', quantity: 'per day' },
      { category: 'Clothing', name: 'Pyjamas' },
      { category: 'Clothing', name: 'Toiletries bag' },
      { category: 'Travel', name: 'Chargers and cables' },
      { category: 'Travel', name: 'Travel documents' },
      { category: 'Health', name: 'Medications' },
      { category: 'Miscellaneous', name: 'Snacks for the road' },
      { category: 'Miscellaneous', name: 'Reusable water bottles' },
    ];
    for (const [name, items] of [
      ['Camping trip', CAMPING_TEMPLATE_ITEMS],
      ['Weekend getaway', generic],
    ] as const) {
      run(
        'INSERT INTO packing_templates (id, household_id, name, items, created_at) VALUES (?, ?, ?, ?, ?)',
        newId('tpl'),
        householdId,
        name,
        JSON.stringify(items),
        nowIso(),
      );
    }
  });
}

export function applyTemplate(tripId: string, templateId: string): number {
  const tpl = get<{ items: string }>('SELECT items FROM packing_templates WHERE id = ?', templateId);
  if (!tpl) return 0;
  const items = JSON.parse(tpl.items) as { category: string; name: string; quantity?: string }[];
  let added = 0;
  tx(() => {
    for (const item of items) {
      const exists = get<{ id: string }>(
        'SELECT id FROM trip_packing WHERE trip_id = ? AND LOWER(name) = LOWER(?)',
        tripId,
        item.name,
      );
      if (exists) continue;
      run(
        'INSERT INTO trip_packing (id, trip_id, name, category, quantity, version) VALUES (?, ?, ?, ?, ?, 1)',
        newId('pk'),
        tripId,
        item.name,
        item.category,
        item.quantity ?? null,
      );
      added += 1;
    }
  });
  return added;
}
