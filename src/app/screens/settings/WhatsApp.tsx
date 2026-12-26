import { useEffect, useState } from 'react';
import { OptRow } from '../../components/pickers';
import { PlaceTree } from '../../components/PlaceTree';
import { useHub, useRt } from '../../context';
import { connectCode, contactState, disconnect, MAX_OFFERED, sendOffer, type ContactState } from '../../mail';
import { setPrefs } from '../../prefs';
import { usePrefs } from '../../usePrefs';
import { Sheet, useOverlays } from '../../ui/overlays';
import { Button, Choices, Section, Switch, TextButton } from '../../ui/primitives';
import { G } from '../../ui/glyphs';

/**
 * The hub's WhatsApp contact (docs/10-WHATSAPP.md): connect my phone, and pick the folders it
 * offers me. Not there at all while the hub has no number of its own.
 */
export function WhatsApp() {
  const rt = useRt();
  const hub = useHub();
  const prefs = usePrefs();
  const { openSheet, toast } = useOverlays();
  const [state, setState] = useState<ContactState | null>(null);
  useEffect(() => {
    let live = true;
    const ask = () => void contactState(rt).then((s) => live && setState(s));
    ask();
    const off = rt.onRelay(ask);
    return () => {
      live = false;
      off();
    };
  }, [rt]);
  if (!state?.on) return null;

  const folders = (prefs.whatsapp?.folders ?? []).map((id) => hub.list(id)?.name).filter(Boolean);
  const stop = async () => {
    try {
      await disconnect(rt);
      setPrefs({ whatsapp: null });
      setState({ ...state, phones: [] });
      toast('WhatsApp is disconnected');
    } catch {
      toast('Couldn’t reach your hub. Try again in a moment.');
    }
  };

  return (
    <Section title="WhatsApp" action={state.phones.length ? <TextButton onClick={() => void stop()}>Disconnect</TextButton> : undefined}>
      <div className="group">
        {state.phones.length ? (
          <>
            <OptRow
              icon={G.whatsapp}
              title="Write to it"
              sub={state.trouble ? troubleText(state.trouble.code) : `From ${state.phones.map((p) => (p ? `the phone ending ${p}` : 'your WhatsApp')).join(', ')}`}
              chev={!!state.number}
              onClick={state.number ? () => window.open(chatUrl(state.number), '_blank', 'noopener') : undefined}
            />
            <OptRow
              icon={G.folder}
              title="Folders it offers"
              sub={folders.length ? folders.join(', ') : 'Pick some, and it asks where each thing goes'}
              value={folders.length || undefined}
              chev
              onClick={() => openSheet((close) => <OfferSheet onClose={close} />)}
            />
          </>
        ) : (
          <OptRow
            icon={G.whatsapp}
            title="Connect my WhatsApp"
            sub="Write to our contact, and it’s added here"
            chev
            onClick={() => openSheet((close) => <ConnectSheet number={state.number} onClose={close} onDone={setState} />)}
          />
        )}
      </div>
    </Section>
  );
}

const chatUrl = (number: string | null, text?: string) => `https://wa.me/${number ?? ''}${text ? `?text=${encodeURIComponent(text)}` : ''}`;

/** Why it isn't answering (Meta's own codes: 190 is a key that ran out, or was taken back). */
function troubleText(code: number): string {
  if (code === 190) return 'Its key has run out, so it can’t answer. Make a new one (docs/10-WHATSAPP.md).';
  return `It couldn’t answer last time (${code || 'no connection'}). What you send is still added.`;
}

/** One message from my phone, with a code in it, and it's mine from then on. */
function ConnectSheet({ number, onClose, onDone }: { number: string | null; onClose: () => void; onDone: (s: ContactState) => void }) {
  const rt = useRt();
  const { openSheet } = useOverlays();
  const [code, setCode] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    connectCode(rt).then(setCode, () => setFailed(true));
  }, [rt]);
  useEffect(() => {
    if (!code) return;
    let done = false;
    const look = setInterval(() => {
      void contactState(rt).then((s) => {
        if (!s?.phones.length || done) return;
        done = true;
        setPrefs({ whatsapp: { folders: [] } });
        onDone(s);
        onClose();
        // What it can offer comes next: without any, all it can ask is "both of us or only me".
        openSheet((close) => <OfferSheet first onClose={close} />);
      });
    }, 2000);
    return () => {
      done = true;
      clearInterval(look);
    };
  }, [code, rt, onClose, onDone, openSheet]);
  return (
    <Sheet onClose={onClose} title="Connect my WhatsApp">
      <p className="sheet__lede">Send our contact this code from your phone. After that, anything you write to it is added here.</p>
      <div className="codepanel" aria-live="polite">
        {code ? <span className="codepanel__code num">{code}</span> : failed ? <span className="codepanel__err">Couldn’t reach your hub. Try again in a moment.</span> : <span className="codepanel__wait">Making a code…</span>}
        <span className="codepanel__meta">{code ? `${number ? `To +${number} · ` : ''}works for 30 min · once` : ' '}</span>
      </div>
      {code && number ? (
        <Button block icon={G.whatsapp} style={{ marginTop: 20 }} onClick={() => window.open(chatUrl(number, `Gila Hub ${code}`), '_blank', 'noopener')}>
          Send it
        </Button>
      ) : null}
      <p className="hint">Meta, who runs WhatsApp, can read what you write there. The hub locks it as it arrives.</p>
    </Sheet>
  );
}

/** The folders it offers me, a tap each; the first ones picked are offered first. */
function OfferSheet({ onClose, first }: { onClose: () => void; first?: boolean }) {
  const rt = useRt();
  const prefs = usePrefs();
  const { toast } = useOverlays();
  const picked = prefs.whatsapp?.folders ?? [];
  const flip = (id: string) => {
    if (!picked.includes(id) && picked.length >= MAX_OFFERED) return toast(`WhatsApp has room for ${MAX_OFFERED}. Take one off first.`);
    setPrefs({ whatsapp: { folders: picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id] } });
  };
  const done = () => {
    void sendOffer(rt).catch(() => {});
    onClose();
  };
  return (
    <Sheet onClose={onClose} title={first ? 'Connected. Which folders?' : 'Folders it offers'}>
      <p className="sheet__lede">It asks where each thing goes, or name one: “shopping: milk, eggs”. The hub and Meta see these names, and nothing inside them.</p>
      <PlaceTree
        onPick={(p) => p && flip(p.listId)}
        lead={(l) => <Switch on={picked.includes(l.id)} label={`Offer ${l.name}`} onChange={() => flip(l.id)} />}
        label="Folders WhatsApp offers"
      />
      <Choices choices={[{ label: picked.length ? 'Done' : 'Later', run: done }]} />
    </Sheet>
  );
}
