import { useState } from 'react';
import { Icon } from './Icon.js';
import { BugReportDialog } from './BugReportDialog.js';
import { useApp } from '../lib/store.js';

interface BugReportButtonProps {
  className?: string;
  /** Hide the icon in tight text-only rows such as the Help header. */
  icon?: boolean;
}

function appVersion(serverVersion: string | undefined): string {
  if (serverVersion) return serverVersion;
  return typeof __FCC_VERSION__ === 'string' && __FCC_VERSION__ ? __FCC_VERSION__ : '0.0.0';
}

/** Opens the local bug report dialog with the app version filled in. */
export function BugReportButton({ className = 'btn btn--sm btn--ghost', icon = true }: BugReportButtonProps) {
  const { bootstrap } = useApp();
  const [open, setOpen] = useState(false);
  const version = appVersion(bootstrap?.version);

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        data-focusable
      >
        {icon ? <Icon name="alert" size={15} /> : null} Report a bug
      </button>
      <BugReportDialog open={open} version={version} onClose={() => setOpen(false)} />
    </>
  );
}
