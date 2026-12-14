import { useEffect, useState } from 'preact/hooks';
import { getTransport, isSimMode } from '../ble';
import { loadKnownTrainer, saveKnownTrainer, type KnownTrainer } from '../workout/library';

interface Flag {
  title: string;
  address: string;
  what: string;
  forOpenCycle: string;
  risk: string;
  advice: string;
  level: 'good' | 'warn';
}

/** Chrome flags that matter to OpenCycle, with plain-language risks. Chrome blocks links to chrome:// pages. */
export const FLAGS: Flag[] = [
  {
    title: 'Remember Bluetooth permissions',
    address: 'chrome://flags/#enable-web-bluetooth-new-permissions-backend',
    what: 'Chrome remembers which Bluetooth devices you allowed each site to use, across visits, instead of forgetting them when the page closes.',
    forOpenCycle: 'May turn on "Start with <your trainer>" on the ride page, so you skip the device list.',
    risk: 'Low. Only sites you already gave a device to get anything: they can reconnect to that device later without asking. You can remove access in Chrome\'s site settings for any site.',
    advice: 'The one to try first, if the ride page says this browser can\'t reconnect.',
    level: 'good',
  },
  {
    title: 'Experimental Web Platform features',
    address: 'chrome://flags/#enable-experimental-web-platform-features',
    what: 'Turns on a large set of unfinished web features at once, for every site you visit.',
    forOpenCycle: 'On some Chrome versions the "reconnect to a known device" feature sits behind this one. On some Linux setups Web Bluetooth itself needs it.',
    risk: 'Higher. These features haven\'t finished Chrome\'s security review, and the flag applies to all your browsing (banking included), not just OpenCycle.',
    advice: 'Not worth it just to skip the device list. Only use it if Web Bluetooth doesn\'t work at all without it.',
    level: 'warn',
  },
];

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState<string>();
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone('Copied');
    } catch {
      setDone('Copy failed: select the address and copy it');
    }
    setTimeout(() => setDone(undefined), 3000);
  }
  return <button onClick={copy}>{done ?? 'Copy address'}</button>;
}

const yesNo = (v: boolean | undefined, yes: string, no: string) =>
  v === undefined ? <span class="muted">checking…</span> : v ? <span class="good">{yes}</span> : <span class="warn">{no}</span>;

export function AdvancedPage() {
  const transport = getTransport();
  const [available, setAvailable] = useState<boolean>();
  const [known, setKnown] = useState<KnownTrainer | undefined>(() => loadKnownTrainer(transport.kind));
  useEffect(() => { void transport.isAvailable().then(setAvailable); }, []);
  const canRemember = transport.canRemember();

  function forget() {
    saveKnownTrainer(transport.kind, undefined);
    setKnown(undefined);
  }

  return (
    <>
      <div class="panel">
        <h2>This browser</h2>
        <table class="kv">
          <tbody>
            <tr><td>Web Bluetooth</td><td data-testid="adv-bluetooth">{yesNo(available, 'available', 'not available')}</td></tr>
            <tr><td>Reconnect to a known trainer without the device list</td>
              <td data-testid="adv-remember">{yesNo(canRemember, 'supported', 'not supported')}</td></tr>
          </tbody>
        </table>
        {isSimMode() && <p class="muted">Simulator mode: these answers are about the simulated trainer, not your browser.</p>}
      </div>

      <div class="panel">
        <h2>Remembered trainer</h2>
        {known ? (
          <>
            <p data-testid="adv-known">{known.name ?? known.id}</p>
            <p class="muted">Saved after your last ride. {canRemember ? 'The ride page offers "Start with" it.' : 'This browser still asks you to pick it each time.'}</p>
            <button onClick={forget}>Forget this trainer</button>
          </>
        ) : (
          <p class="muted" data-testid="adv-known">None yet. The trainer you ride with is saved once a ride connects.</p>
        )}
      </div>

      <div class="panel">
        <h2>Chrome flags</h2>
        <p>
          Flags are experimental Chrome settings. They apply to the whole browser, not only this app, and Chrome may change
          or remove them in any update. OpenCycle works without any of them: at worst you pick the trainer from a list.
        </p>
        <p class="muted">
          Chrome doesn't let websites link to its settings pages, so copy an address, paste it into the address bar, set the
          flag to Enabled and press Relaunch. To undo, open <code>chrome://flags</code> and press "Reset all". In Edge, use
          the same address with <code>edge://</code> instead of <code>chrome://</code>.
        </p>
      </div>
      {FLAGS.map((f) => (
        <div class="panel" key={f.address} data-testid="adv-flag">
          <h2>{f.title}</h2>
          <p><code>{f.address}</code></p>
          <CopyButton text={f.address} />
          <table class="kv">
            <tbody>
              <tr><td>What it does</td><td>{f.what}</td></tr>
              <tr><td>For OpenCycle</td><td>{f.forOpenCycle}</td></tr>
              <tr><td>Risk</td><td>{f.risk}</td></tr>
            </tbody>
          </table>
          <p class={f.level}>{f.advice}</p>
        </div>
      ))}
    </>
  );
}
