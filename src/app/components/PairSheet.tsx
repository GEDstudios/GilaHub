import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useState } from 'react';
import { formatInviteCode } from '../../core/ids';
import { createInvite } from '../../core/session';
import { useHub, useRt } from '../context';
import { Sheet, useOverlays } from '../ui/overlays';
import { G } from '../ui/glyphs';
import { Choices, Button, Seg } from '../ui/primitives';

function QR({ text }: { text: string }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [text]);
  return <div className="qr" dangerouslySetInnerHTML={{ __html: svg }} />;
}

/**
 * Invite the partner, or add another of my own devices. A device can be added read only: for an AI
 * agent's connector (docs/09-CLAUDE.md), which then sees what I see and changes nothing. The code
 * says so, sealed, so the agent can't widen it.
 */
export function PairSheet({ kind, onClose }: { kind: 'partner' | 'device'; onClose: () => void }) {
  const rt = useRt();
  const hub = useHub();
  const { toast } = useOverlays();
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(30 * 60);
  const [reader, setReader] = useState(false);

  const make = (readOnly = reader) => {
    setError(null);
    setCode(null);
    createInvite(rt.session, kind, hub.me()?.name, hub.me()?.color, { readOnly })
      .then(({ code }) => {
        setCode(code);
        setLeft(30 * 60);
      })
      .catch(() => setError('Couldn’t reach your hub. Check your connection and try again.'));
  };

  useEffect(() => {
    if (rt.relay) make();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rt.relay]);

  useEffect(() => {
    if (!code) return;
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [code]);

  const link = code ? `${location.origin}/?join=${code}` : '';
  // What the agent's computer runs to join (a read-only code is for the connector, not the app).
  const command = code ? `node mcp/dist/gila-mcp.mjs pair ${location.origin} ${formatInviteCode(code)}` : '';
  const title = kind === 'partner' ? 'Bring your person in' : 'Add another device';

  if (!rt.relay) {
    return (
      <Sheet onClose={onClose} title={title}>
        <p className="sheet__lede">
          {kind === 'partner'
            ? 'For now Gila Hub lives on this device only, so there’s no one to invite yet.'
            : 'For now Gila Hub lives on this device only, so there’s no other device to add yet.'}
        </p>
        <p className="hint">Pairing turns on once your hub is running. The README says how.</p>
        <Button quiet block style={{ marginTop: 20 }} onClick={onClose}>
          Got it
        </Button>
      </Sheet>
    );
  }

  return (
    <Sheet onClose={onClose} title={title}>
      {kind === 'device' ? (
        <div className="pairkind">
          <Seg
            label="What it may do"
            value={reader ? 'read' : 'full'}
            options={[
              { value: 'full', label: 'Everything' },
              { value: 'read', label: 'Read only' },
            ]}
            onChange={(v) => {
              setReader(v === 'read');
              make(v === 'read');
            }}
          />
        </div>
      ) : null}
      {reader ? (
        <>
          <p className="sheet__lede">For an AI agent: it sees what you see, and changes nothing.</p>
          <ol className="pairsteps">
            <li>
              On the computer it runs on, in Gila Hub’s folder, run <strong>npm run mcp:build</strong>, then:
            </li>
            {code ? (
              <li>
                <code className="paircmd" dir="ltr">
                  {command}
                </code>
              </li>
            ) : null}
          </ol>
        </>
      ) : (
        <ol className="pairsteps">
          <li>
            {kind === 'partner' ? 'On their phone, open' : 'On the other device, open'} <strong>{location.host}</strong> and add it to the Home Screen.
          </li>
          <li>
            Open Gila Hub there, tap <strong>I have a code</strong>, and type:
          </li>
        </ol>
      )}
      <div className="codepanel" aria-live="polite">
        {code ? <span className="codepanel__code num">{formatInviteCode(code)}</span> : error ? <span className="codepanel__err">{error}</span> : <span className="codepanel__wait">Making a code…</span>}
        <span className="codepanel__meta">{code ? (left ? `Works for ${Math.ceil(left / 60)} min · once` : 'Expired') : ' '}</span>
      </div>
      {code && !reader ? (
        <div className="pairqr">
          <QR text={link} />
          <span>Or scan it</span>
        </div>
      ) : null}
      <Choices
        row
        choices={[
          { label: 'New code', icon: G.reload, quiet: true, run: () => make() },
          code && reader && 'clipboard' in navigator
            ? { label: 'Copy', icon: G.copy, run: () => void navigator.clipboard.writeText(command).then(() => toast('Copied'), () => toast('Couldn’t copy here.')) }
            : code && 'share' in navigator
              ? { label: 'Share', icon: G.share, run: () => void navigator.share({ title: 'Gila Hub', text: `Join me on Gila Hub. Code: ${formatInviteCode(code)}`, url: link }).catch(() => {}) }
              : { label: 'Done', run: onClose },
        ]}
      />
    </Sheet>
  );
}
