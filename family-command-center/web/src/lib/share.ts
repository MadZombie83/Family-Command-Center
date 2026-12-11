/** Clipboard APIs are absent on ordinary LAN HTTP. Keep copying usable there. */
export async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(value); return; } catch { /* try local fallback */ }
  }
  const field = document.createElement('textarea');
  field.value = value; field.readOnly = true;
  field.style.position = 'fixed'; field.style.opacity = '0';
  const previous = document.activeElement as HTMLElement | null;
  document.body.appendChild(field); field.select();
  try { if (!document.execCommand('copy')) throw new Error('Select and copy the address manually.'); }
  finally { field.remove(); previous?.focus(); }
}

export async function shareLink(title: string, url: string): Promise<'shared' | 'copied' | 'cancelled'> {
  if (navigator.share) {
    try { await navigator.share({ title, url }); return 'shared'; }
    catch (error) { if ((error as Error).name === 'AbortError') return 'cancelled'; }
  }
  await copyText(url); return 'copied';
}
