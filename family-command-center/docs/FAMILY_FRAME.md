# Family Frame

Grandma presses one button and sees the grandkids' latest photos. The photos
live on the household server that FCC already runs. No second computer, no
photo-frame appliance, no streaming box: the TV app draws the slideshow, and
the server stores and serves the albums.

Family Frame is part of FCC 0.10.0 and later. Still photos only.

## What a TV shows

- **Studio page.** In Kiosk Studio, **Family Frame** is one of the modules you
  can put on a page. A page that shows it displays one photo at a time, and can
  be made Home so the screen opens in photos.
- **Shortcut.** The kiosk header has a **Photos** button and the TV app's menu
  also has **Photos**. One press opens the slideshow full screen, a second press
  or Back returns to the page underneath.
- **Back returns.** Back (Escape, `GoBack`, Tizen `10009`, or the Back button on
  a paired remote) closes the photos and returns to the screen underneath. It
  does not leave the kiosk.
- **Left/Right** move between photos. The slideshow also advances by itself.
- **Last photo stays.** If the server drops for a moment, the current photo
  stays on screen. When the server answers again, the list is replaced: a photo
  removed during the outage stops showing at that moment.
- **New photos appear without a refresh.** The TV listens to the household
  change stream (a `frame` change) and also rechecks every 15 seconds.

## Choosing the screen

The first time a TV opens FCC it says hello to the server, which adds it to the
household's list of screens. **Settings → Family Frame → TV screens** shows that
list: each screen's name, its album, and whether it starts in photos. A parent
can set up another TV from a phone, so one TV can start in photos while another
still starts on the calendar.

A new screen is named **TV 1**, **TV 2** and so on until someone renames it.
The name can be changed in the list or on the TV itself.

A parent or administrator can delete a TV from the list. Deleting removes that
screen's settings and signs every TV session bound to it out. Albums, photos and
upload links stay. The same TV is added again after it connects and pairs again.

Everything is **off by default**:

| Setting | Default | Where |
| --- | --- | --- |
| Album for a screen | none | Settings → Family Frame → TV screens, or the TV |
| Open Family Frame when FCC starts | off | the same list, or the TV |
| Open after idle (minutes, 0 = off) | off | Advanced, or the TV |
| Seconds per photo | 12 | Advanced, or the TV |

The **Advanced** switch is one control in the Family Frame panel and is off by
default. It is remembered per browser.

### The TV editing lock stays on

A television keeps the household editing lock on by default, because
administration belongs on a phone. Photos only change what that one screen
shows, so they are the exception: on the TV, open **Settings → Photos on this
TV** and choose the album, the startup behaviour and the screen name without
turning the lock off. If the household has no album yet, the TV also offers
**Create album**, so a parent can start the frame from the television itself.
That is the only album a locked TV may make; a second one needs a phone. Photo
uploads and upload links always need a phone or computer. The server allows a
TV session to change only its own screen settings while the lock is on (`PUT
/api/frame/device`) and to create the first album; every other frame change
still answers `403 tv_read_only`.

## Who sees what

- Albums belong to one household. Another household's albums, photos, files and
  invites are not found (`404`), even with a valid session on the other server.
- A guest upload link (an invite) adds photos to **one album** and reads
  **nothing**. It cannot list photos, open the album, read the calendar or see
  members. It answers with the household name, the album name, whether approval
  is needed, and how many photos it has sent.
- A relative can be outside the network. The link works on the public HTTPS
  address (Caddy or Shared HTTPS); with no remote access configured, only the
  home network can open it.
- The household can **revoke** a link at any time. The old link then answers
  `404`, and an upload attempt adds nothing.
- **Approval is optional.** When an album requires approval, a guest photo
  arrives as `pending`, is invisible to every TV, and waits in Settings for
  Approve or Remove. A household's own uploads are approved at once.
- Only an admin or parent can manage albums, links and other screens. A child
  cannot open the Family Frame settings.

## Location data

Every photo is re-written before it is stored:

- JPEG: the Exif block (GPS, device, time), IPTC and comment segments are
  removed. The picture data is copied unchanged.
- PNG: `eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME` and colour-profile chunks are
  removed.
- Only JPEG and PNG are accepted, so no format can keep hidden metadata.

The file on disk, the file the TV loads and every backup copy therefore carry
no location. FCC does not resize photos; it stores what it accepted (up to
12 MB).

## Limits of the first cut

- Stills only. No video, no live photos, no albums shared between households.
- 12 MB per photo, 500 photos per album, 20 open upload links per album,
  60 uploads per link per hour and address.
- Photos live in `<data>/frame/`. They are included in `npm run backup` as part
  of the data folder, and in a moved database they must be moved with it.
- No thumbnails: the TV and the settings grid load the stored photo.
- A guest page needs the public HTTPS address to work from outside the home.

## Try it

1. Create an album: on the TV under Settings → Photos on this TV, or on a
   phone under Settings → Family Frame. Add photos from a phone or an upload
   link.
2. Open FCC on the TV once. It appears under **TV screens**.
3. Choose that screen's album, then turn on **Starts in photos** if it should
   open in photos at boot. On the TV you can do the same under Settings →
   Photos on this TV, without turning the editing lock off.
4. Create an upload link for a relative and send it. Their photo appears on the
   TV within a few seconds.

## API (for power users)

Household (session; admin or parent):

```
GET    /api/frame/albums
POST   /api/frame/albums {name}
PATCH  /api/frame/albums/:id {name?, approvalRequired?}
DELETE /api/frame/albums/:id
GET    /api/frame/albums/:id
POST   /api/frame/albums/:id/photos     raw JPEG/PNG body
DELETE /api/frame/photos/:id
POST   /api/frame/photos/:id/approve
POST   /api/frame/photos/:id/reject
GET    /api/frame/photos/:id/file
GET    /api/frame/invites
POST   /api/frame/albums/:id/invites {label?}
DELETE /api/frame/invites/:id
GET    /api/frame/device?key=...&screen=1&name=...   (screen=1 registers a TV running Kiosk Studio)
GET    /api/frame/devices                              (only screens locked into Kiosk Studio)
DELETE /api/frame/devices/:key                         (removes the screen and signs it out)
PUT    /api/frame/device {key, name, albumId, startOnPhotos, idleMinutes, slideshowSeconds, kioskLocked}
GET    /api/frame/slideshow?key=...      (or ?album=...)
```

Guest, no session:

```
GET    /api/frame/invite/:token
POST   /api/frame/invite/:token/photos  raw JPEG/PNG body
```

The guest page is `/frame-upload/<token>`.
