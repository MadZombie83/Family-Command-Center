import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icon.js';
import { Modal } from './ui.js';
import {
  MAX_NOTES_LENGTH,
  buildIssueUrl,
  collectEnvironment,
  defaultIssueTitle,
  formatBugReport,
  formatDiagnostics,
  recentErrors,
  reportFileName,
} from '../lib/bug-report.js';

interface BugReportDialogProps {
  open: boolean;
  version: string;
  onClose: () => void;
}

/**
 * "Report a bug" dialog: shows the small set of diagnostics collected on this
 * device, lets the person add what happened, then copies, downloads or opens
 * a prefilled GitHub issue. Nothing leaves the device until the person acts.
 */
export function BugReportDialog({ open, version, onClose }: BugReportDialogProps) {
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState('');

  // One snapshot per opening so the preview does not change while the person
  // is reading or typing.
  const snapshot = useMemo(
    () =>
      open
        ? { environment: collectEnvironment(), errors: recentErrors.list(), time: new Date() }
        : null,
    [open],
  );

  useEffect(() => {
    if (!open) return;
    setNotes('');
    setStatus('');
  }, [open]);

  const diagnostics = useMemo(
    () => (snapshot ? formatDiagnostics({ version, environment: snapshot.environment, errors: snapshot.errors, time: snapshot.time }) : ''),
    [snapshot, version],
  );
  const report = useMemo(
    () =>
      snapshot
        ? formatBugReport({ version, environment: snapshot.environment, errors: snapshot.errors, notes, time: snapshot.time })
        : '',
    [snapshot, version, notes],
  );

  const handleClose = () => {
    setNotes('');
    setStatus('');
    onClose();
  };

  const copyReport = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(report);
        setStatus('Report copied to clipboard.');
        return;
      }
    } catch {
      // Clipboard permission can be refused on a local network address; use the fallback below.
    }
    try {
      const area = document.createElement('textarea');
      area.value = report;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const copied = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
      area.remove();
      setStatus(copied ? 'Report copied to clipboard.' : 'Could not copy automatically. Select the preview text and copy it.');
    } catch {
      setStatus('Could not copy automatically. Select the preview text and copy it.');
    }
  };

  const downloadReport = () => {
    const fileName = reportFileName(version, snapshot?.time);
    try {
      if (typeof URL.createObjectURL !== 'function') throw new Error('Blob downloads are not available');
      const blob = new Blob([report], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setStatus(`Downloaded ${fileName}.`);
    } catch {
      setStatus('Could not download the report here. Use Copy report instead.');
    }
  };

  const openIssue = () => {
    const url = buildIssueUrl({ title: defaultIssueTitle(notes), body: report });
    try {
      window.open(url, '_blank', 'noopener,noreferrer');
      setStatus('Opening GitHub in a new tab. Check the report, then submit the issue.');
    } catch {
      setStatus('Could not open GitHub. Use Copy report and open the repository issues page.');
    }
  };

  return (
    <Modal
      open={open}
      title="Report a bug"
      icon="help"
      wide
      onClose={handleClose}
      footer={
        <>
          <button type="button" className="btn" onClick={handleClose} data-focusable>
            Close
          </button>
          <div className="spacer" />
          <button type="button" className="btn" onClick={() => void copyReport()} data-focusable>
            <Icon name="check" size={15} /> Copy report
          </button>
          <button type="button" className="btn" onClick={downloadReport} data-focusable>
            <Icon name="download" size={15} /> Download report
          </button>
          <button type="button" className="btn btn--primary" onClick={openIssue} data-focusable>
            <Icon name="help" size={15} /> Open GitHub issue
          </button>
        </>
      }
    >
      <p className="bug-report__note">
        This report is collected on this device. Nothing is sent automatically. Do not include passwords, PINs, tokens,
        invitation or pairing links, household information or personal data. Security problems belong in a private
        report: see <code>SECURITY.md</code> or email <a href="mailto:chezburbermerch@gmail.com">chezburbermerch@gmail.com</a>.
      </p>
      <label className="field">
        <span className="field__label">Collected automatically</span>
        <textarea
          className="textarea bug-report__preview"
          readOnly
          rows={12}
          value={diagnostics}
          aria-label="Collected diagnostic report"
        />
      </label>
      <label className="field">
        <span className="field__label">What happened? (optional)</span>
        <textarea
          className="textarea"
          rows={4}
          maxLength={MAX_NOTES_LENGTH}
          value={notes}
          onChange={(event) => {
            setNotes(event.target.value);
            setStatus('');
          }}
          placeholder="Steps to reproduce, what you expected and what happened instead."
        />
      </label>
      <p className="bug-report__note">
        Your notes are added below the collected details. Review the report before you share it.
      </p>
      {status ? (
        <p className="bug-report__status" role="status" aria-live="polite">
          {status}
        </p>
      ) : null}
    </Modal>
  );
}
