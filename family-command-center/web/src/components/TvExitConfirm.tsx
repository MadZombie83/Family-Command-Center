import { useEffect, useState } from 'react';
import { Icon } from './Icon.js';
import { Modal } from './ui.js';
import { useBranding } from '../lib/branding.js';
import { cancelExitTvApp, confirmExitTvApp, isExitPromptOpen, subscribeExitPrompt } from '../lib/tv-mode.js';

/**
 * Closing the app cannot be undone with the remote's Back button, so every Exit
 * control asks first. Mounted once, beside the app screens, so it covers the
 * shell, kiosk and profile screens alike.
 */
export function TvExitConfirm() {
  const [open, setOpen] = useState(isExitPromptOpen);
  const { branding } = useBranding();
  useEffect(() => subscribeExitPrompt(setOpen), []);

  return (
    <Modal
      open={open}
      title={`Exit ${branding.appName}?`}
      icon="logout"
      onClose={cancelExitTvApp}
      footer={
        <>
          <button className="btn" onClick={cancelExitTvApp} data-focusable data-focus-default data-focus-key="exit-stay">
            Stay
          </button>
          <div className="spacer" />
          <button className="btn btn--danger" onClick={confirmExitTvApp} data-focusable data-focus-key="exit-close">
            <Icon name="logout" size={17} /> Exit and close
          </button>
        </>
      }
    >
      <p style={{ margin: 0 }}>Are you sure you want to exit?</p>
      <p className="muted" style={{ margin: 0 }}>
        The TV app closes completely. Press Back, or choose Stay, to keep using it.
      </p>
    </Modal>
  );
}
