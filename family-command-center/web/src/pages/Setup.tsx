import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useApp } from '../lib/store.js';
import { Icon } from '../components/Icon.js';
import { api } from '../lib/api.js';
import { ModuleManager } from '../components/ModuleManager.js';
import { defaultModuleState, type ModuleState } from '../../../shared/modules.js';

const COMMON_ZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
  'Europe/London',
  'Europe/Berlin',
  'Australia/Sydney',
  'UTC',
];

const ZONE_LABELS: Record<string, string> = {
  'America/New_York': 'Eastern Time — New York',
  'America/Chicago': 'Central Time — Chicago',
  'America/Denver': 'Mountain Time — Denver',
  'America/Phoenix': 'Arizona Time — Phoenix',
  'America/Los_Angeles': 'Pacific Time — Los Angeles',
  'America/Anchorage': 'Alaska Time — Anchorage',
  'Pacific/Honolulu': 'Hawaii Time — Honolulu',
  'Europe/London': 'United Kingdom — London',
  'Europe/Berlin': 'Central Europe — Berlin',
  'Australia/Sydney': 'Australia — Sydney',
  UTC: 'UTC — no local time change',
};

const STEPS = ['family', 'you', 'password', 'pin', 'timezone', 'sample', 'modules'] as const;
type AnswerStep = (typeof STEPS)[number];
type Step = 'welcome' | AnswerStep | 'review' | 'done';
const PROGRESS_STEPS = [...STEPS, 'review'] as const;
type ProgressStep = (typeof PROGRESS_STEPS)[number];

const STEP_NAMES: Record<ProgressStep, string> = {
  family: 'Family name',
  you: 'Your name',
  password: 'Password',
  pin: 'Quick PIN',
  timezone: 'Time zone',
  sample: 'Example data',
  modules: 'Modules',
  review: 'Check your answers',
};

const FIELD_IDS: Partial<Record<Step, string>> = {
  family: 'setup-family',
  you: 'setup-you',
  password: 'setup-password',
  pin: 'setup-pin',
};

type Answers = {
  householdName: string;
  adminName: string;
  password: string;
  pin: string;
  timezone: string;
  sample: boolean;
  modules: ModuleState;
};

const zoneLabelCache = new Map<string, string>(Object.entries(ZONE_LABELS));

function zoneLabel(zone: string): string {
  const cached = zoneLabelCache.get(zone);
  if (cached) return cached;
  const city = zone.split('/').pop()?.replace(/_/g, ' ') ?? zone.replace(/_/g, ' ');
  let timeName = '';
  try {
    const parts = new Intl.DateTimeFormat('en', {
      timeZone: zone,
      timeZoneName: 'longGeneric',
    }).formatToParts(new Date());
    timeName = parts.find((part) => part.type === 'timeZoneName')?.value ?? '';
  } catch {
    /* an older browser or unknown zone: show the place name only */
  }
  const label = timeName ? `${city} — ${timeName}` : city;
  zoneLabelCache.set(zone, label);
  return label;
}

function friendlySetupError(failure: Error & { code?: string }): string {
  const message = failure.message ?? '';
  if (failure.code === 'validation_failed') {
    return 'Some answers need a small fix. Check your answers and try again.';
  }
  if (failure.code === 'bad_request') {
    return /timezone/i.test(message)
      ? 'We could not use that time zone. Choose a place close to you and try again.'
      : 'Some answers need a small fix. Check your answers and try again.';
  }
  return message || 'Could not create your home. Check the connection and try again.';
}

export function SetupPage() {
  const { bootstrap, refresh, notify } = useApp();
  const detected = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Denver';
    } catch {
      return 'America/Denver';
    }
  }, []);
  const [step, setStep] = useState<Step>('welcome');
  const [householdName, setHouseholdName] = useState('');
  const [adminName, setAdminName] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [timezone, setTimezone] = useState(detected);
  const [sample, setSample] = useState(false);
  const [modules, setModules] = useState<ModuleState>(() => defaultModuleState());
  const [showPassword, setShowPassword] = useState(false);
  const [showPin, setShowPin] = useState(false);
  const [showZonePicker, setShowZonePicker] = useState(false);
  const [returnToReview, setReturnToReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  const editSnapshot = useRef<Answers | null>(null);

  const zones = useMemo(() => {
    const set = new Set<string>(COMMON_ZONES);
    set.add(detected);
    try {
      for (const zone of (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []) {
        set.add(zone);
      }
    } catch {
      /* older browsers: curated list only */
    }
    const common = COMMON_ZONES.filter((zone) => set.has(zone));
    const rest = Array.from(set)
      .filter((zone) => !common.includes(zone))
      .sort((a, b) => zoneLabel(a).localeCompare(zoneLabel(b), 'en'));
    return { common, rest };
  }, [detected]);

  const progressNumber = step === 'review'
    ? PROGRESS_STEPS.length
    : STEPS.includes(step as AnswerStep)
      ? STEPS.indexOf(step as AnswerStep) + 1
      : 0;
  const inProgress = progressNumber > 0;
  const brandName = bootstrap?.brandingName ?? 'Family Command Center';

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const fieldId = FIELD_IDS[step];
    if (fieldId) {
      document.getElementById(fieldId)?.focus();
      return;
    }
    headingRef.current?.focus();
  }, [step]);

  useEffect(() => {
    if (step !== 'password') setShowPassword(false);
    if (step !== 'pin') setShowPin(false);
  }, [step]);

  useEffect(() => {
    if (showZonePicker) document.getElementById('setup-timezone')?.focus();
  }, [showZonePicker]);

  function clearError() {
    if (error) setError(null);
  }

  function validate(target: AnswerStep): string | null {
    if (target === 'family' && !householdName.trim()) return 'Type your family name to continue.';
    if (target === 'you' && !adminName.trim()) return 'Type your name to continue.';
    if (target === 'password' && password.length < 8) return 'Use at least 8 characters for your password.';
    if (target === 'pin' && pin.length > 0 && !/^\d{4,8}$/.test(pin)) return 'Use 4 to 8 numbers, or leave this empty.';
    if (target === 'timezone' && !timezone) return 'Choose a time zone to continue.';
    return null;
  }

  function validateAll(): { step: AnswerStep; problem: string } | null {
    for (const target of STEPS) {
      const problem = validate(target);
      if (problem) return { step: target, problem };
    }
    return null;
  }

  function showProblem(target: AnswerStep, problem: string) {
    setError(problem);
    const fieldId = FIELD_IDS[target];
    if (fieldId) document.getElementById(fieldId)?.focus();
  }

  function goNext() {
    if (step === 'welcome') {
      setError(null);
      setStep('family');
      return;
    }
    if (step === 'review' || step === 'done') return;
    const problem = validate(step);
    if (problem) {
      showProblem(step, problem);
      return;
    }
    setError(null);
    if (returnToReview) {
      editSnapshot.current = null;
      setReturnToReview(false);
      setStep('review');
      return;
    }
    const index = STEPS.indexOf(step);
    setStep(index === STEPS.length - 1 ? 'review' : STEPS[index + 1]);
  }

  function goBack() {
    if (step === 'welcome' || step === 'done') return;
    setError(null);
    if (step === 'review') {
      setStep('modules');
      return;
    }
    if (returnToReview) {
      const previous = editSnapshot.current;
      if (previous) {
        editSnapshot.current = null;
        setHouseholdName(previous.householdName);
        setAdminName(previous.adminName);
        setPassword(previous.password);
        setPin(previous.pin);
        setTimezone(previous.timezone);
        setSample(previous.sample);
        setModules(previous.modules);
        setReturnToReview(false);
        setStep('review');
        return;
      }
      const problem = validate(step);
      if (problem) {
        showProblem(step, problem);
        return;
      }
      setReturnToReview(false);
      setStep('review');
      return;
    }
    if (step === 'family') {
      setStep('welcome');
      return;
    }
    const index = STEPS.indexOf(step);
    if (index > 0) setStep(STEPS[index - 1]);
  }

  function editStep(target: AnswerStep) {
    setError(null);
    editSnapshot.current = { householdName, adminName, password, pin, timezone, sample, modules };
    setReturnToReview(true);
    if (target === 'timezone') setShowZonePicker(false);
    setStep(target);
  }

  async function finish() {
    const invalid = validateAll();
    if (invalid) {
      editSnapshot.current = null;
      setReturnToReview(true);
      if (invalid.step === 'timezone') setShowZonePicker(true);
      setError(invalid.problem);
      setStep(invalid.step);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/setup', {
        householdName: householdName.trim(),
        timezone,
        adminName: adminName.trim(),
        password,
        ...(pin ? { pin } : {}),
        loadSampleData: sample,
        modules: modules.active,
      });
      setPassword('');
      setPin('');
      setShowPassword(false);
      setShowPin(false);
      setStep('done');
    } catch (failure) {
      const problem = failure as Error & { code?: string };
      if (problem.code === 'already_setup') {
        await refresh();
        return;
      }
      setError(friendlySetupError(problem));
    } finally {
      setBusy(false);
    }
  }

  async function openHome() {
    setBusy(true);
    setError(null);
    try {
      await refresh();
      notify('Household created. Welcome home.', 'success');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (step === 'done') {
      void openHome();
      return;
    }
    if (step === 'review') {
      void finish();
      return;
    }
    goNext();
  }

  const pinHelp = pin.length === 0
    ? 'Leave this empty if you do not want a PIN.'
    : pin.length < 4
      ? `Add ${4 - pin.length} more ${4 - pin.length === 1 ? 'number' : 'numbers'}.`
      : pin.length < 8
        ? 'Your PIN is ready. You can add up to 8 numbers.'
        : 'Your PIN is ready.';

  const summaryRows: { step: AnswerStep; label: string; value: string }[] = [
    { step: 'family', label: 'Family name', value: householdName.trim() },
    { step: 'you', label: 'Your name', value: adminName.trim() },
    { step: 'password', label: 'Password', value: 'Chosen — hidden' },
    { step: 'pin', label: 'Quick PIN', value: pin ? 'Chosen — hidden' : 'Not added' },
    { step: 'timezone', label: 'Time zone', value: zoneLabel(timezone) },
    { step: 'sample', label: 'Example data', value: sample ? 'Yes' : 'No' },
    {
      step: 'modules',
      label: 'Modules',
      value: `${modules.active.length} active · ${modules.inactive.length} inactive`,
    },
  ];

  const primaryLabel =
    step === 'welcome'
      ? 'Let’s start'
      : step === 'done'
        ? busy ? 'Opening…' : 'Open our home'
        : step === 'review'
          ? busy ? 'Creating your home…' : 'Create our home'
          : returnToReview
            ? 'Save and review'
            : step === 'pin' && pin.length === 0
              ? 'Skip for now'
              : 'Next';

  return (
    <div className="auth-screen setup-screen">
      <main className="setup-card" aria-labelledby="setup-heading">
        <header className="setup-top">
          <div className="setup-brand">
            <span className="setup-brand__mark" aria-hidden="true">
              <Icon name="home" size={22} strokeWidth={1.9} />
            </span>
            <span>{brandName}</span>
          </div>
          <span className="setup-time">
            <Icon name={step === 'welcome' ? 'clock' : step === 'done' ? 'check' : 'shield'} size={15} />
            {step === 'welcome' ? 'About 2 minutes' : step === 'done' ? 'All done' : 'Private to your home'}
          </span>
        </header>

        {inProgress ? (
          <div
            className="setup-progress"
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={1}
            aria-valuemax={PROGRESS_STEPS.length}
            aria-valuenow={progressNumber}
          >
            <div className="setup-progress__top">
              <span>Step {progressNumber} of {PROGRESS_STEPS.length}</span>
              <strong>{STEP_NAMES[step as ProgressStep]}</strong>
            </div>
            <div className="setup-progress__track" aria-hidden="true">
              <div
                className="setup-progress__fill"
                style={{ width: `${(progressNumber / PROGRESS_STEPS.length) * 100}%` }}
              />
            </div>
          </div>
        ) : null}

        <form className="setup-form" onSubmit={handleSubmit} noValidate>
          <div className="setup-step" key={step}>
            {step === 'welcome' ? (
              <>
                <div className="setup-hero" aria-hidden="true">
                  <Icon name="home" size={42} strokeWidth={1.8} />
                </div>
                <h2 id="setup-heading" ref={headingRef} tabIndex={-1} className="setup-title">
                  Let’s set up your home.
                </h2>
                <p className="setup-lead">
                  We will ask a few easy questions. It takes about 2 minutes.
                </p>
                <ul className="setup-points">
                  <li><Icon name="check" size={17} /> One question at a time.</li>
                  <li><Icon name="check" size={17} /> You can change anything later.</li>
                  <li><Icon name="check" size={17} /> Your data stays private to your home.</li>
                </ul>
              </>
            ) : null}

            {step === 'family' ? (
              <>
                <h2 id="setup-heading" ref={headingRef} tabIndex={-1} className="setup-title">
                  What should we call your family?
                </h2>
                <p className="setup-lead">
                  This name shows at the top of your home screen and on your TV.
                </p>
                <div className="setup-field">
                  <label className="setup-label" htmlFor="setup-family">Family name</label>
                  <input
                    id="setup-family"
                    className="input setup-control"
                    value={householdName}
                    onChange={(event) => { setHouseholdName(event.target.value); clearError(); }}
                    placeholder="The Miller Family"
                    maxLength={80}
                    autoComplete="off"
                    aria-describedby={error ? 'setup-family-help setup-error' : 'setup-family-help'}
                    aria-invalid={error ? true : undefined}
                  />
                  <p id="setup-family-help" className="setup-help">For example: The Miller Family</p>
                </div>
              </>
            ) : null}

            {step === 'you' ? (
              <>
                <h2 id="setup-heading" ref={headingRef} tabIndex={-1} className="setup-title">
                  What is your name?
                </h2>
                <p className="setup-lead">
                  You are the first person in this home. You can add more people later.
                </p>
                <div className="setup-field">
                  <label className="setup-label" htmlFor="setup-you">Your name</label>
                  <input
                    id="setup-you"
                    className="input setup-control"
                    value={adminName}
                    onChange={(event) => { setAdminName(event.target.value); clearError(); }}
                    placeholder="Alex"
                    maxLength={40}
                    autoComplete="given-name"
                    aria-describedby={error ? 'setup-you-help setup-error' : 'setup-you-help'}
                    aria-invalid={error ? true : undefined}
                  />
                  <p id="setup-you-help" className="setup-help">Use the name your family calls you.</p>
                </div>
              </>
            ) : null}

            {step === 'password' ? (
              <>
                <h2 id="setup-heading" ref={headingRef} tabIndex={-1} className="setup-title">
                  Make a password.
                </h2>
                <p className="setup-lead">
                  You will use this password to sign in on a phone or computer.
                </p>
                <div className="setup-field">
                  <label className="setup-label" htmlFor="setup-password">Password</label>
                  <div className="setup-input-wrap">
                    <input
                      id="setup-password"
                      className="input setup-control"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => { setPassword(event.target.value); clearError(); }}
                      maxLength={200}
                      autoComplete="new-password"
                      aria-describedby={error ? 'setup-password-rule setup-error' : 'setup-password-rule'}
                      aria-invalid={error ? true : undefined}
                    />
                    <button
                      type="button"
                      className="setup-reveal"
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <p
                    id="setup-password-rule"
                    className={`setup-rule ${password.length >= 8 ? 'setup-rule--ok' : ''}`}
                  >
                    {password.length >= 8
                      ? <Icon name="check" size={16} />
                      : <span className="setup-rule__dot" aria-hidden="true" />}
                    <span>{password.length >= 8 ? 'At least 8 characters — done' : 'At least 8 characters'}</span>
                  </p>
                </div>
                <div className="setup-tip">
                  <Icon name="lock" size={18} />
                  <span>Pick something only you know. Four short words can be easier to remember.</span>
                </div>
              </>
            ) : null}

            {step === 'pin' ? (
              <>
                <h2 id="setup-heading" ref={headingRef} tabIndex={-1} className="setup-title">
                  Add a quick PIN.
                </h2>
                <p className="setup-lead">
                  A PIN is 4 to 8 numbers. It is a fast way to sign in on your TV or shared screen.
                </p>
                <div className="setup-field">
                  <label className="setup-label" htmlFor="setup-pin">Quick PIN (optional)</label>
                  <div className="setup-input-wrap">
                    <input
                      id="setup-pin"
                      className="input setup-control"
                      type={showPin ? 'text' : 'password'}
                      value={pin}
                      onChange={(event) => {
                        setPin(event.target.value.replace(/\D/g, '').slice(0, 8));
                        clearError();
                      }}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={8}
                      autoComplete="new-password"
                      placeholder="••••"
                      aria-describedby={error ? 'setup-pin-help setup-error' : 'setup-pin-help'}
                      aria-invalid={error ? true : undefined}
                    />
                    <button
                      type="button"
                      className="setup-reveal"
                      onClick={() => setShowPin((value) => !value)}
                      aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                    >
                      {showPin ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <p id="setup-pin-help" className="setup-help">{pinHelp}</p>
                </div>
              </>
            ) : null}

            {step === 'timezone' ? (
              <>
                <h2 id="setup-heading" ref={headingRef} tabIndex={-1} className="setup-title">
                  Is this your time zone?
                </h2>
                <p className="setup-lead">
                  We found this from your device. It keeps events and reminders on time.
                </p>
                <div className="setup-detected">
                  <span className="setup-detected__icon" aria-hidden="true">
                    <Icon name="mapPin" size={24} />
                  </span>
                  <div>
                    <strong className="setup-detected__label">{zoneLabel(timezone)}</strong>
                    <span className="setup-detected__zone">{timezone.replace(/_/g, ' ')}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn--sm setup-change"
                  onClick={() => setShowZonePicker((value) => !value)}
                  aria-expanded={showZonePicker}
                  aria-controls="setup-zone-picker"
                >
                  {showZonePicker ? 'Keep this time zone' : 'Change time zone'}
                </button>
                {showZonePicker ? (
                  <div id="setup-zone-picker" className="setup-field setup-zone-picker">
                    <label className="setup-label" htmlFor="setup-timezone">Time zone</label>
                    <select
                      id="setup-timezone"
                      className="select setup-control"
                      value={timezone}
                      onChange={(event) => { setTimezone(event.target.value); clearError(); }}
                      aria-describedby={error ? 'setup-timezone-help setup-error' : 'setup-timezone-help'}
                      aria-invalid={error ? true : undefined}
                    >
                      <optgroup label="Common time zones">
                        {zones.common.map((zone) => (
                          <option key={zone} value={zone}>{zoneLabel(zone)}</option>
                        ))}
                      </optgroup>
                      <optgroup label="More time zones">
                        {zones.rest.map((zone) => (
                          <option key={zone} value={zone}>{zoneLabel(zone)}</option>
                        ))}
                      </optgroup>
                    </select>
                    <p id="setup-timezone-help" className="setup-help">Pick the place closest to you. You can type to search.</p>
                  </div>
                ) : null}
              </>
            ) : null}

            {step === 'sample' ? (
              <>
                <h2 id="setup-heading" ref={headingRef} tabIndex={-1} className="setup-title">
                  Would you like example data?
                </h2>
                <p className="setup-lead">
                  Example data helps you look around. You can delete it later.
                </p>
                <div className="setup-choices" role="radiogroup" aria-label="Example data">
                  <label className={`setup-choice ${!sample ? 'setup-choice--selected' : ''}`}>
                    <input
                      type="radio"
                      name="setup-sample"
                      value="fresh"
                      checked={!sample}
                      onChange={() => { setSample(false); clearError(); }}
                    />
                    <span className="setup-choice__icon" aria-hidden="true">
                      <Icon name="home" size={23} />
                    </span>
                    <span className="setup-choice__text">
                      <strong className="setup-choice__title">Start with an empty home</strong>
                      <span className="setup-choice__hint">You will add your own family, chores, and plans.</span>
                    </span>
                  </label>
                  <label className={`setup-choice ${sample ? 'setup-choice--selected' : ''}`}>
                    <input
                      type="radio"
                      name="setup-sample"
                      value="sample"
                      checked={sample}
                      onChange={() => { setSample(true); clearError(); }}
                    />
                    <span className="setup-choice__icon" aria-hidden="true">
                      <Icon name="users" size={23} />
                    </span>
                    <span className="setup-choice__text">
                      <strong className="setup-choice__title">Add example data</strong>
                      <span className="setup-choice__hint">
                        Look around with sample people, chores, bills, and a trip. You can delete it later.
                      </span>
                    </span>
                  </label>
                </div>
              </>
            ) : null}

            {step === 'modules' ? (
              <>
                <h2 id="setup-heading" ref={headingRef} tabIndex={-1} className="setup-title">
                  Make FCC your own.
                </h2>
                <p className="setup-lead">
                  Choose the modules your family uses. Drag tiles between Active and Inactive, or use the arrow and
                  +/− buttons. You can change this later in Settings → Modules.
                </p>
                <ModuleManager variant="setup" value={modules} onChange={setModules} />
              </>
            ) : null}

            {step === 'review' ? (
              <>
                <h2 id="setup-heading" ref={headingRef} tabIndex={-1} className="setup-title">
                  Check your answers.
                </h2>
                <p className="setup-lead">
                  Make sure everything looks right. Select Edit to change an answer.
                </p>
                <dl className="setup-summary">
                  {summaryRows.map((row) => (
                    <div className="setup-summary__row" key={row.step}>
                      <dt>{row.label}</dt>
                      <dd>{row.value}</dd>
                      <button
                        type="button"
                        className="btn btn--sm btn--ghost setup-edit"
                        onClick={() => editStep(row.step)}
                        aria-label={`Edit ${row.label.toLowerCase()}`}
                      >
                        Edit
                      </button>
                    </div>
                  ))}
                </dl>
                <p className="setup-help setup-review-note">
                  <Icon name="shield" size={15} /> Your password and PIN are never shown.
                </p>
              </>
            ) : null}

            {step === 'done' ? (
              <>
                <div className="setup-hero setup-hero--done" aria-hidden="true">
                  <Icon name="check" size={42} strokeWidth={2} />
                </div>
                <h2 id="setup-heading" ref={headingRef} tabIndex={-1} className="setup-title">
                  Your home is ready!
                </h2>
                <p className="setup-lead">
                  {householdName.trim() || 'Your home'} is set up. You can open it now.
                </p>
                <div className="setup-next-steps">
                  <p className="setup-next-steps__title">What you can do next</p>
                  <ul>
                    <li><Icon name="users" size={18} /><span>Add your family in Settings → Profiles.</span></li>
                    <li><Icon name="wifi" size={18} /><span>Connect your TV when you are ready.</span></li>
                    <li><Icon name="settings" size={18} /><span>Change your look or add calendars in Settings.</span></li>
                  </ul>
                </div>
              </>
            ) : null}
          </div>

          {error ? (
            <div id="setup-error" className="banner banner--danger setup-error" role="alert">
              <Icon name="alert" size={18} />
              <span>{error}</span>
            </div>
          ) : null}

          <div className={`setup-actions ${step === 'welcome' || step === 'done' ? 'setup-actions--single' : ''}`}>
            {step !== 'welcome' && step !== 'done' ? (
              <button type="button" className="btn setup-back" onClick={goBack} disabled={busy}>
                {returnToReview ? 'Cancel' : 'Back'}
              </button>
            ) : null}
            <button type="submit" className="btn btn--primary setup-next" disabled={busy}>
              {primaryLabel}
              {busy ? null : <Icon name="arrowRight" size={17} />}
            </button>
          </div>
        </form>

        {step !== 'done' ? (
          <p className="setup-foot">You can change these answers later in Settings.</p>
        ) : null}
      </main>
    </div>
  );
}
