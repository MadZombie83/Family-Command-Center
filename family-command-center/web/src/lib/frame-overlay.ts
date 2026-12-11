/**
 * Whether the Family Frame slideshow is on screen.
 *
 * Back is shared by the TV shell, the kiosk and the slideshow. While the photos
 * are open, Back belongs to them: it closes the photos and leaves the screen
 * underneath exactly as it was. This tiny flag lets the TV shell skip its own
 * Back handling without learning about the slideshow.
 */
let open = false;

export function setFrameOverlayOpen(value: boolean): void {
  open = value;
}

export function isFrameOverlayOpen(): boolean {
  return open;
}
