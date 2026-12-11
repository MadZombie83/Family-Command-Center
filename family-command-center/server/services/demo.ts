import { get, run, tx } from '../db.js';
import { newId } from '../lib/ids.js';
import { addDays, dateTimeToUtc, localDate, nowIso } from '../lib/time.js';
import { ensureTemplates, applyTemplate, syncTripEvent } from './trips.js';

/**
 * Optional sample household. Never loaded automatically: the setup screen
 * offers it so a new installation can be explored (and the design compared)
 * without inventing the family's real data.
 */
export function seedDemoData(params: {
  householdId: string;
  tz: string;
  adminId: string;
  adminName: string;
}): void {
  const { householdId, tz, adminId } = params;
  const now = nowIso();
  const today = localDate(now, tz);

  tx(() => {
    const mkProfile = (name: string, role: string, color: string, avatar: string, order: number): string => {
      const id = newId('prf');
      run(
        `INSERT INTO profiles (id, household_id, display_name, role, color, avatar, permissions, notification_prefs,
           active, sort_order, created_at, updated_at, version)
         VALUES (?, ?, ?, ?, ?, ?, '{}', '{}', 1, ?, ?, ?, 1)`,
        id,
        householdId,
        name,
        role,
        color,
        avatar,
        order,
        now,
        now,
      );
      return id;
    };

    const sam = mkProfile('Sam', 'parent', '#ec4899', '👩', 1);
    const emma = mkProfile('Emma', 'child', '#22c55e', '👧', 2);
    const liam = mkProfile('Liam', 'child', '#a855f7', '👦', 3);

    /* ------------------------------ groceries ------------------------------ */
    // Reuse the default list created during setup so the dashboard and the
    // grocery module agree on where the household's shopping happens.
    const existingDefault = get<{ id: string }>(
      'SELECT id FROM grocery_lists WHERE is_default = 1 ORDER BY created_at LIMIT 1',
    );
    const mainList =
      existingDefault?.id ??
      (() => {
        const id = newId('lst');
        run(
          `INSERT INTO grocery_lists (id, household_id, name, store, kind, is_default, sort_order, created_at)
           VALUES (?, ?, 'Groceries', NULL, 'shopping', 1, 0, ?)`,
          id,
          householdId,
          now,
        );
        return id;
      })();
    const costco = newId('lst');
    run(
      `INSERT INTO grocery_lists (id, household_id, name, store, kind, is_default, sort_order, created_at)
       VALUES (?, ?, 'Costco Run', 'Costco', 'shopping', 0, 1, ?)`,
      costco,
      householdId,
      now,
    );

    const groceries: [string, string, string | null, string, boolean][] = [
      ['Bananas', 'Produce', '1 bunch', emma, false],
      ['Apples', 'Produce', '4', liam, true],
      ['Cherry tomatoes', 'Produce', '1 pint', sam, false],
      ['Lettuce', 'Produce', '1 head', adminId, false],
      ['Milk', 'Dairy & Refrigerated', '1 gal', adminId, false],
      ['Eggs', 'Dairy & Refrigerated', '1 dozen', sam, true],
      ['Greek yogurt', 'Dairy & Refrigerated', '32 oz', emma, false],
      ['Pasta', 'Pantry', '2 boxes', emma, false],
      ['Pasta sauce', 'Pantry', '2 jars', adminId, false],
      ['Paper towels', 'Household', null, liam, false],
      ['Laundry detergent', 'Household', null, sam, true],
    ];
    for (const [name, category, qty, addedBy, done] of groceries) {
      run(
        `INSERT INTO grocery_items (id, list_id, household_id, name, category, quantity, done, done_by, done_at,
            added_by, created_at, updated_at, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        newId('grc'),
        mainList,
        householdId,
        name,
        category,
        qty,
        done ? 1 : 0,
        done ? addedBy : null,
        done ? now : null,
        addedBy,
        now,
        now,
      );
    }
    run(
      `INSERT INTO grocery_items (id, list_id, household_id, name, category, quantity, done, added_by, created_at, updated_at, version)
       VALUES (?, ?, ?, 'Paper plates', 'Household', '200 ct', 0, ?, ?, ?, 1)`,
      newId('grc'),
      costco,
      householdId,
      sam,
      now,
      now,
    );

    run(
      `INSERT INTO inventory_items (id, household_id, name, quantity, unit, location, low_stock, updated_at)
       VALUES (?, ?, 'Paper towels', '1', 'roll', 'Utility closet', 1, ?)`,
      newId('inv'),
      householdId,
      now,
    );

    /* -------------------------------- chores ------------------------------- */
    const mkChore = (input: {
      title: string;
      category: string;
      points: number;
      recurrence: object;
      members: string[];
      rotation: boolean;
      requireApproval: boolean;
    }): string => {
      const id = newId('chr');
      run(
        `INSERT INTO chores (id, household_id, title, category, points, require_approval, recurrence, rotation_enabled,
           rotation_member_ids, rotation_index, active, created_by, created_at, updated_at, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?, 1)`,
        id,
        householdId,
        input.title,
        input.category,
        input.points,
        input.requireApproval ? 1 : 0,
        JSON.stringify(input.recurrence),
        input.rotation ? 1 : 0,
        JSON.stringify(input.members),
        adminId,
        now,
        now,
      );
      return id;
    };

    mkChore({
      title: 'Take Out Trash',
      category: 'Household',
      points: 2,
      recurrence: { freq: 'DAILY', interval: 1, dueTime: '17:00' },
      members: [liam],
      rotation: false,
      requireApproval: false,
    });
    mkChore({
      title: 'Load Dishwasher',
      category: 'Kitchen',
      points: 2,
      recurrence: { freq: 'DAILY', interval: 1, dueTime: '19:00' },
      members: [emma, liam],
      rotation: true,
      requireApproval: false,
    });
    mkChore({
      title: 'Feed the Pets',
      category: 'Pets',
      points: 1,
      recurrence: { freq: 'DAILY', interval: 1, dueTime: '18:00' },
      members: [liam],
      rotation: false,
      requireApproval: true,
    });
    mkChore({
      title: 'Clean Bathrooms',
      category: 'Cleaning',
      points: 5,
      recurrence: { freq: 'WEEKLY', interval: 1, byweekday: [6], dueTime: '10:00' },
      members: [adminId, sam, emma, liam],
      rotation: true,
      requireApproval: true,
    });
    mkChore({
      title: 'Laundry',
      category: 'Household',
      points: 4,
      recurrence: { freq: 'WEEKLY', interval: 1, byweekday: [3], dueTime: '18:00' },
      members: [sam, adminId, emma, liam],
      rotation: true,
      requireApproval: true,
    });
    mkChore({
      title: 'Set the Dinner Table',
      category: 'Kitchen',
      points: 1,
      recurrence: { freq: 'DAILY', interval: 1, dueTime: '18:30' },
      members: [emma],
      rotation: false,
      requireApproval: false,
    });

    /* -------------------------------- events ------------------------------- */
    const mkEvent = (input: {
      title: string;
      date: string;
      start: string;
      end: string;
      category: string;
      location?: string;
      participants: string[];
      recurrence?: object | null;
    }): string => {
      const id = newId('evt');
      run(
        `INSERT INTO events (id, household_id, title, location, starts_at, ends_at, all_day, category, created_by,
           recurrence, series_id, status, invitees, reminders, created_at, updated_at, version)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'confirmed', '[]', '[60]', ?, ?, 1)`,
        id,
        householdId,
        input.title,
        input.location ?? null,
        dateTimeToUtc(input.date, input.start, tz),
        dateTimeToUtc(input.date, input.end, tz),
        input.category,
        adminId,
        input.recurrence ? JSON.stringify(input.recurrence) : null,
        id,
        now,
        now,
      );
      for (const profileId of input.participants) {
        run('INSERT OR IGNORE INTO event_participants (event_id, profile_id) VALUES (?, ?)', id, profileId);
      }
      return id;
    };

    mkEvent({
      title: 'Soccer Practice',
      date: today,
      start: '17:30',
      end: '19:00',
      category: 'sports',
      location: 'Riverside Fields',
      participants: [liam],
      recurrence: { freq: 'WEEKLY', interval: 1, byweekday: [2, 4] },
    });
    mkEvent({
      title: 'Piano Lesson',
      date: today,
      start: '15:30',
      end: '16:15',
      category: 'activities',
      location: 'Miller Music Studio',
      participants: [emma],
      recurrence: { freq: 'WEEKLY', interval: 1, byweekday: [2] },
    });
    mkEvent({
      title: 'Family Dinner',
      date: today,
      start: '19:00',
      end: '20:00',
      category: 'family',
      location: 'Home',
      participants: [adminId, sam, emma, liam],
      recurrence: { freq: 'DAILY', interval: 1 },
    });
    mkEvent({
      title: 'Dentist Appointment',
      date: addDays(today, 1),
      start: '16:00',
      end: '17:00',
      category: 'health',
      location: 'Bright Smiles Dental',
      participants: [emma],
    });
    mkEvent({
      title: 'Parent-Teacher Meeting',
      date: addDays(today, 2),
      start: '18:30',
      end: '19:30',
      category: 'school',
      location: 'Riverside Elementary',
      participants: [sam],
    });
    mkEvent({
      title: 'Soccer Tournament',
      date: addDays(today, 4),
      start: '09:00',
      end: '12:00',
      category: 'sports',
      location: 'Northside Sports Complex',
      participants: [liam],
    });

    /* --------------------------------- bills -------------------------------- */
    const mkBill = (input: {
      name: string;
      provider: string;
      amount: number;
      category: string;
      day: string;
      autopay: boolean;
    }) => {
      const id = newId('bil');
      run(
        `INSERT INTO bills (id, household_id, name, provider, amount_cents, category, recurrence, due_date, autopay,
            active, created_at, updated_at, version)
         VALUES (?, ?, ?, ?, ?, ?, 'MONTHLY', ?, ?, 1, ?, ?, 1)`,
        id,
        householdId,
        input.name,
        input.provider,
        input.amount,
        input.category,
        input.day,
        input.autopay ? 1 : 0,
        now,
        now,
      );
      return id;
    };

    mkBill({ name: 'Internet', provider: 'Xfinity', amount: 7999, category: 'Utilities', day: addDays(today, 3), autopay: true });
    mkBill({ name: 'Electricity', provider: 'City Power', amount: 12467, category: 'Utilities', day: addDays(today, 5), autopay: false });
    mkBill({ name: 'Water', provider: 'City Water', amount: 4820, category: 'Utilities', day: addDays(today, 8), autopay: false });
    mkBill({ name: 'Phone', provider: 'Family Mobile', amount: 14400, category: 'Utilities', day: addDays(today, 6), autopay: true });
    mkBill({ name: 'Mortgage', provider: 'Home Loan', amount: 187200, category: 'Housing', day: addDays(today, 11), autopay: true });
    mkBill({ name: 'Insurance', provider: 'Home & Auto', amount: 21650, category: 'Insurance', day: addDays(today, 13), autopay: true });
    mkBill({ name: 'Streaming', provider: 'Subscriptions', amount: 4797, category: 'Subscriptions', day: addDays(today, -2), autopay: true });

    for (const [category, limit] of [
      ['Utilities', 40000],
      ['Groceries', 80000],
      ['Subscriptions', 10000],
      ['Fuel', 40000],
      ['Household', 10000],
    ] as const) {
      run(
        'INSERT OR IGNORE INTO budgets (id, household_id, category, monthly_limit_cents) VALUES (?, ?, ?, ?)',
        newId('bdg'),
        householdId,
        category,
        limit,
      );
    }

    /* --------------------------------- trip --------------------------------- */
    const tripId = newId('trp');
    const startDate = addDays(today, 14);
    const endDate = addDays(today, 19);
    run(
      `INSERT INTO trips (id, household_id, title, destination, start_date, end_date, notes, budget_cents,
          participant_ids, status, created_at, updated_at, version)
       VALUES (?, ?, 'Family Camping Trip', 'Lake Pinecrest State Park', ?, ?, ?, 140000, ?, 'confirmed', ?, ?, 1)`,
      tripId,
      householdId,
      startDate,
      endDate,
      'Five days at the lake — arrive before dark on Tuesday.',
      JSON.stringify([adminId, sam, emma, liam]),
      now,
      now,
    );
    ensureTemplates(householdId);
    const template = get<{ id: string }>("SELECT id FROM packing_templates WHERE name = 'Camping trip'");
    if (template) applyTemplate(tripId, template.id);
    for (const [name, person] of [
      ['Book campsite & permits', adminId],
      ['Reserve kayak rentals', sam],
      ['Plan hiking route', liam],
      ['Prep & pack meals', emma],
    ] as const) {
      run(
        'INSERT INTO trip_tasks (id, trip_id, title, assigned_to, done, version) VALUES (?, ?, ?, ?, ?, 1)',
        newId('tt'),
        tripId,
        name,
        person,
        name.startsWith('Book') || name.startsWith('Reserve') ? 1 : 0,
      );
    }
    const itinerary: [string, string, string, boolean, string, number, string][] = [
      [startDate, '09:00', 'Drive to Lake Pinecrest', true, 'Arrive ~1:30 PM', 42000, 'Travel'],
      [addDays(startDate, 1), '10:00', 'Hiking — Ridge Trail', false, '', 0, 'Activities'],
      [addDays(startDate, 2), '09:00', 'Kayaking & Lake Day', true, 'Kayak rentals · swim · relax', 0, 'Activities'],
      [addDays(startDate, 3), '19:00', 'Campfire & Stargazing', false, 'Dinner at camp · s’mores', 0, 'Food'],
      [addDays(startDate, 4), '10:00', 'Explore & Family Games', false, 'Nature center · games at camp', 0, 'Activities'],
      [endDate, '10:00', 'Pack Up & Head Home', false, 'Depart 10:00 AM', 0, 'Travel'],
    ];
    for (const [date, time, title, reservation, notes, cost, category] of itinerary) {
      run(
        `INSERT INTO trip_itinerary (id, trip_id, date, time, title, notes, is_reservation, confirmation, cost_cents, budget_category, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        newId('iti'),
        tripId,
        date,
        time,
        title,
        notes,
        reservation ? 1 : 0,
        reservation ? `CNF-${Math.floor(100000 + Math.random() * 899999)}` : null,
        cost,
        category,
      );
    }
    run(
      `INSERT INTO trip_itinerary (id, trip_id, date, time, title, notes, is_reservation, confirmation, cost_cents, budget_category, version)
       VALUES (?, ?, ?, '15:00', 'Lodging — campsite #42', 'Two nights reserved', 1, 'CNF-482910', 28000, 'Lodging', 1)`,
      newId('iti'),
      tripId,
      startDate,
    );
    for (const [date, meal, title, cook] of [
      [startDate, 'dinner', 'Campfire chili', adminId],
      [addDays(startDate, 1), 'dinner', 'Grilled burgers', sam],
      [addDays(startDate, 2), 'dinner', 'Foil packet salmon', adminId],
    ] as const) {
      run(
        'INSERT INTO trip_meals (id, trip_id, date, meal_type, title, assigned_to, version) VALUES (?, ?, ?, ?, ?, ?, 1)',
        newId('tm'),
        tripId,
        date,
        meal,
        title,
        cook,
      );
    }

    const trip = get<{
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
      status: 'planning' | 'confirmed' | 'completed' | 'cancelled';
      created_at: string;
      updated_at: string;
      version: number;
    }>('SELECT * FROM trips WHERE id = ?', tripId);
    if (trip) {
      syncTripEvent(
        {
          id: trip.id,
          title: trip.title,
          destination: trip.destination,
          startDate: trip.start_date,
          endDate: trip.end_date,
          notes: trip.notes,
          budgetCents: trip.budget_cents,
          cover: trip.cover,
          participantIds: JSON.parse(trip.participant_ids) as string[],
          status: trip.status,
          createdAt: trip.created_at,
          updatedAt: trip.updated_at,
          version: trip.version,
        },
        tz,
      );
    }

  });
}
