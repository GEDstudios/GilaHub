import { useState } from 'react';
import type { Hub } from '../../core/hub';
import { useHub } from '../context';
import { haptic } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { Sheet, useOverlays } from '../ui/overlays';
import { usePasteImages } from '../ui/pasteImage';
import { readImage, shrinkImage } from './Sketch';
import { TOAST } from '../ui/tokens';
import { G } from '../ui/glyphs';
import { Button } from '../ui/primitives';

/**
 * Photos on a task or a folder: a strip of little prints (each a touch turned, like the notes),
 * a + at its end for another, a tap opens one big. On a computer a copied picture can be pasted
 * straight on. They're kept the way the thing is: an Only me
 * task's photos are only mine.
 */

/** A picture file made small enough to keep. */
const photoOf = async (f: File): Promise<string> => shrinkImage(await readImage(f), 1080);

/** Ask for a photo (the camera or the library) and make it small enough to keep. Call it from a tap. */
export function pickPhoto(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    document.body.append(input);
    let settled = false;
    const done = (v: string | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(v);
    };
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return done(null);
      photoOf(f)
        .then(done)
        .catch(() => done(null));
    };
    // Closed without picking (where the browser says so).
    input.addEventListener('cancel', () => done(null));
    input.click();
  });
}

/** Pick a photo and put it on `on` ("item:<id>", "list:<id>"). Call it from a tap. */
export async function addPhotoTo(hub: Hub, toast: (text: string, opts?: { ms?: number }) => void, on: string): Promise<void> {
  const url = await pickPhoto();
  if (!url) return;
  hub.addPhoto(on, url);
  haptic('success');
  toast('Photo added', { ms: TOAST.short });
}

export function useAddPhoto(on: string) {
  const hub = useHub();
  const { toast } = useOverlays();
  return () => addPhotoTo(hub, toast, on);
}

/** Pictures pasted, made small enough to keep, in their order. One that can't be opened is said, and left out. */
export async function photosFrom(files: File[], toast: (text: string) => void): Promise<string[]> {
  const read = await Promise.allSettled(files.map(photoOf));
  const urls = read.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  if (urls.length < files.length) toast('Couldn’t open that picture');
  return urls;
}

/**
 * While this page or sheet is on top, a picture pasted goes on `on` ("item:<id>", "list:<id>"), or,
 * with the cursor in a row's name, on that row's task. One paste, one Undo.
 */
export function usePastePhotos(on: string, enabled = true): void {
  const hub = useHub();
  const { toast } = useOverlays();
  usePasteImages((files, field) => {
    const row = hub.item(field?.closest<HTMLElement>('li.row[data-id]')?.dataset.id);
    if (row && !hub.canEdit(row)) return;
    const to = row ? `item:${row.id}` : on;
    const id = to.slice(to.indexOf(':') + 1);
    const thing = () => (to.startsWith('item:') ? hub.item(id)?.title : hub.list(id)?.name);
    void photosFrom(files, toast).then((urls) => {
      // (Gone while the picture was being read: nothing to put it on.)
      const name = thing();
      if (!urls.length || name === undefined) return;
      const ids = urls.map((u) => hub.addPhoto(to, u));
      haptic('success');
      toast(`${ids.length > 1 ? `${ids.length} photos` : 'Photo'} added to ${name || 'Untitled'}`, { undo: () => ids.forEach((p) => hub.removePhoto(p)) });
    });
  }, enabled);
}

const TURN = [-3, 2, -1.5, 3, -2.5, 1.5];

export function Photos({ on }: { on: string }) {
  const hub = useHub();
  const { openSheet } = useOverlays();
  const add = useAddPhoto(on);
  const photos = hub.photosOf(on);
  if (!photos.length) return null;
  return (
    <div className="photos" role="group" aria-label="Photos">
      {photos.map((p, i) => {
        const src = hub.shotOf('photo', p.id);
        return (
          <button
            key={p.id}
            type="button"
            className="photos__print"
            style={{ rotate: `${TURN[i % TURN.length]}deg` }}
            aria-label={`Photo ${i + 1}`}
            onClick={() => openSheet((close) => <PhotoSheet id={p.id} onClose={close} />)}
          >
            {src ? <img src={src} alt="" /> : <span className="photos__wait" />}
          </button>
        );
      })}
      <button type="button" className="photos__add" aria-label="Add a photo" onClick={() => void add()}>
        <Icon name={G.photo} />
        <Icon name={G.add} className="photos__plus" />
      </button>
    </div>
  );
}

/** One photo, big; it can be taken off (Undo brings it back). */
function PhotoSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const hub = useHub();
  const { toast } = useOverlays();
  const [src] = useState(() => hub.shotOf('photo', id));
  return (
    <Sheet onClose={onClose} label="Photo">
      <div className="photosheet">
        {src ? <img src={src} alt="" /> : <p className="hint">Still on its way…</p>}
        <Button
          icon={G.delete}
          quiet
          block
          onClick={() => {
            const undo = hub.removePhoto(id);
            onClose();
            toast('Photo removed', { undo });
          }}
        >
          Remove photo
        </Button>
      </div>
    </Sheet>
  );
}
