import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  blockDurationS, blocksFromWorkout, compile, docDurationS, newBlock, newId, normalize, toWorkout, toZwo, zoneSeconds,
  type Block, type BlockKind, type BuilderDoc,
} from '../workout/builder';
import { findWorkout, loadSettings, newWorkoutId, saveWorkout } from '../workout/library';
import { formatClock, zoneOf } from '../workout/timeline';
import { ZONE_COLORS } from '../ui/WorkoutChart';
import { downloadFile } from '../ui/download';
import { navigateWithoutWarning, useLeaveWarning } from '../ui/leaveWarning';

export type BuilderMode = { kind: 'new' } | { kind: 'edit'; id: string } | { kind: 'copy'; id: string };

const KIND_LABEL: Record<BlockKind, string> = { steady: 'Steady', ramp: 'Ramp', intervals: 'Intervals', free: 'Free ride' };
const ZONE_NAME = ['Free ride', 'Z1 recovery', 'Z2 endurance', 'Z3 tempo', 'Z4 threshold', 'Z5 VO2max', 'Z6 anaerobic+'];

function starterDoc(): BuilderDoc {
  return {
    name: 'My workout',
    blocks: [
      { id: newId(), kind: 'ramp', durationS: 600, from: 0.45, to: 0.7 },
      { id: newId(), kind: 'steady', durationS: 1200, power: 0.75 },
      { id: newId(), kind: 'ramp', durationS: 600, from: 0.6, to: 0.4 },
    ],
  };
}

function initial(mode: BuilderMode): { doc: BuilderDoc; id?: string; error?: string } {
  if (mode.kind === 'new') return { doc: starterDoc() };
  const w = findWorkout(mode.id);
  if (!w) return { doc: starterDoc(), error: 'That workout is no longer in this browser, so you are starting a new one.' };
  const blocks = blocksFromWorkout(w, loadSettings().ftpW ?? 200);
  if (mode.kind === 'edit' && w.source === 'custom') return { doc: { name: w.name, description: w.description, blocks }, id: w.id };
  return { doc: { name: `${w.name} (copy)`, description: w.description, blocks } };
}

/** "10" = 10 min, "1:30" = 1 min 30 s, "1:00:00" = 1 h, "45s" = 45 s. Undefined if unreadable. */
export function parseDuration(text: string): number | undefined {
  const t = text.trim().toLowerCase();
  const sec = /^(\d+(?:\.\d+)?)\s*s$/.exec(t);
  if (sec) return Math.round(Number(sec[1]));
  if (!/^\d+(?:\.\d+)?(?::\d{1,2}){0,2}$/.test(t)) return undefined;
  const parts = t.split(':').map(Number);
  if (parts.slice(1).some((p) => p >= 60)) return undefined; // "1:75" or "0:00:99" is a typo, not 2:15
  if (parts.length === 1) return Math.round(parts[0] * 60);
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

function DurationInput({ label, valueS, onCommit, testId }: { label: string; valueS: number; onCommit: (s: number) => void; testId?: string }) {
  const [text, setText] = useState(formatClock(valueS));
  const [bad, setBad] = useState(false);
  // Layout effect, not a plain one: a plain effect runs later, and under load it could land after the
  // rider (or a test) had already typed into the box for a newly selected block, overwriting the typing.
  useLayoutEffect(() => { setText(formatClock(valueS)); setBad(false); }, [valueS]);
  // Read the box itself, not `text`, so what is committed is always what the box shows.
  const commit = (box: HTMLInputElement) => {
    const s = parseDuration(box.value);
    if (s === undefined) { setBad(true); return; }
    setBad(false);
    onCommit(s);
    // If the block clamps the value back to what it was, valueS doesn't change and the effect above
    // doesn't run: show the real length rather than the typed text. A changed value re-renders anyway.
    setText(formatClock(valueS));
  };
  return (
    <label>
      {label}
      <input type="text" inputMode="numeric" value={text} data-testid={testId} aria-invalid={bad} class={bad ? 'invalid' : ''}
        onInput={(e) => setText((e.target as HTMLInputElement).value)} onBlur={(e) => commit(e.currentTarget as HTMLInputElement)}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(e.currentTarget as HTMLInputElement); }} title="Minutes (10), m:ss (1:30), h:mm:ss or seconds (45s)" />
    </label>
  );
}

/** The number in a number box, or undefined when it's empty or unreadable. */
function numberIn(text: string): number | undefined {
  if (text.trim() === '') return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

function PowerInput({ label, value, ftpW, onCommit, testId }: { label: string; value: number; ftpW?: number; onCommit: (p: number) => void; testId?: string }) {
  return (
    <label>
      <span>{label}{ftpW ? <span class="muted"> · {Math.round(value * ftpW)} W</span> : null}</span>
      <span class="unit-input">
        <input type="number" min={30} max={200} step={1} value={Math.round(value * 100)} data-testid={testId}
          onChange={(e) => {
            const box = e.target as HTMLInputElement;
            const n = numberIn(box.value);
            if (n === undefined) box.value = String(Math.round(value * 100)); // a cleared box is not 0%
            else onCommit(n / 100);
          }} />
        <span class="muted">% FTP</span>
      </span>
    </label>
  );
}

/** One block drawn in a 0-100 box: height is power relative to `yMax`. */
function BlockShape({ b, yMax }: { b: Block; yMax: number }) {
  const y = (p: number) => 100 - Math.min(100, (p / yMax) * 100);
  const color = (p: number) => ZONE_COLORS[zoneOf(p)];
  switch (b.kind) {
    case 'steady': return <rect x={0} y={y(b.power)} width={100} height={100 - y(b.power)} fill={color(b.power)} />;
    case 'ramp': return <polygon points={`0,100 0,${y(b.from)} 100,${y(b.to)} 100,100`} fill={color((b.from + b.to) / 2)} />;
    case 'free': return <rect x={0} y={80} width={100} height={20} class="free" />;
    case 'intervals': {
      const pair = b.onS + b.offS;
      const out = [];
      for (let i = 0; i < b.repeat; i++) {
        const x0 = (i / b.repeat) * 100;
        const xOn = x0 + (b.onS / pair / b.repeat) * 100;
        const x1 = ((i + 1) / b.repeat) * 100;
        out.push(<rect key={`on${i}`} x={x0} y={y(b.onPower)} width={xOn - x0} height={100 - y(b.onPower)} fill={color(b.onPower)} />);
        out.push(<rect key={`off${i}`} x={xOn} y={y(b.offPower)} width={x1 - xOn} height={100 - y(b.offPower)} fill={color(b.offPower)} />);
      }
      return <>{out}</>;
    }
  }
}

function describe(b: Block): string {
  const pct = (p: number) => `${Math.round(p * 100)}%`;
  switch (b.kind) {
    case 'steady': return `${formatClock(b.durationS)} at ${pct(b.power)}`;
    case 'ramp': return `${formatClock(b.durationS)} ${pct(b.from)} → ${pct(b.to)}`;
    case 'free': return `${formatClock(b.durationS)} free ride`;
    case 'intervals': return `${b.repeat} × ${formatClock(b.onS)} at ${pct(b.onPower)} / ${formatClock(b.offS)} at ${pct(b.offPower)}`;
  }
}

type Handle = 'duration' | 'power' | 'from' | 'to' | 'repeat';

interface Drag {
  handle: Handle;
  x: number;
  y: number;
  /** The document before the drag, for its single undo step. */
  before: BuilderDoc;
  start: Block;
  pxPerS: number;
  pxPerPower: number;
}

const snapS = (s: number) => (s >= 60 ? Math.round(s / 15) * 15 : Math.round(s / 5) * 5);

export function BuilderPage({ mode }: { mode: BuilderMode }) {
  const init = useRef(initial(mode)).current;
  const [doc, setDoc] = useState<BuilderDoc>(init.doc);
  const [workoutId, setWorkoutId] = useState<string | undefined>(init.id);
  const [selected, setSelected] = useState<string | undefined>(init.doc.blocks[0]?.id);
  const [past, setPast] = useState<BuilderDoc[]>([]);
  const [dirty, setDirty] = useState(mode.kind !== 'edit' || !init.id);
  const [message, setMessage] = useState<string | undefined>(init.error);
  const [yFrozen, setYFrozen] = useState<number | undefined>();
  const drag = useRef<Drag | undefined>(undefined);
  const strip = useRef<HTMLDivElement>(null);
  const ftpW = loadSettings().ftpW;
  useLeaveWarning(dirty, 'Leave the builder? Your unsaved changes will be lost.');

  const total = docDurationS(doc);
  const segments = compile(doc.blocks);
  const peak = Math.max(0, ...doc.blocks.map((b) => b.kind === 'steady' ? b.power : b.kind === 'ramp' ? Math.max(b.from, b.to) : b.kind === 'intervals' ? Math.max(b.onPower, b.offPower) : 0));
  const yMax = yFrozen ?? Math.max(1.3, Math.ceil((peak + 0.15) * 10) / 10);
  const selIndex = doc.blocks.findIndex((b) => b.id === selected);
  const sel = selIndex >= 0 ? doc.blocks[selIndex] : undefined;

  /** Changes the document; `record` = false while dragging, so one drag is one undo step. */
  function change(next: BuilderDoc, record = true) {
    if (record) setPast((p) => [...p.slice(-99), doc]);
    setDoc(next);
    setDirty(true);
    setMessage(undefined);
  }
  const setBlocks = (blocks: Block[], record = true) => change({ ...doc, blocks }, record);
  const updateBlock = (id: string, patch: Partial<Block>, record = true) =>
    setBlocks(doc.blocks.map((b) => (b.id === id ? normalize({ ...b, ...patch } as Block) : b)), record);

  function undo() {
    const prev = past.at(-1);
    if (!prev) return;
    setPast(past.slice(0, -1));
    setDoc(prev);
    setDirty(true);
    if (!prev.blocks.some((b) => b.id === selected)) setSelected(prev.blocks[0]?.id);
  }

  function add(kind: BlockKind) {
    const b = newBlock(kind);
    const at = selIndex >= 0 ? selIndex + 1 : doc.blocks.length;
    setBlocks([...doc.blocks.slice(0, at), b, ...doc.blocks.slice(at)]);
    setSelected(b.id);
    requestAnimationFrame(() => strip.current?.querySelector(`[data-block="${b.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }
  function move(delta: number) {
    if (!sel) return;
    const to = selIndex + delta;
    if (to < 0 || to >= doc.blocks.length) return;
    const list = [...doc.blocks];
    list.splice(selIndex, 1);
    list.splice(to, 0, sel);
    setBlocks(list);
  }
  function duplicate() {
    if (!sel) return;
    const copy = { ...sel, id: newId() };
    setBlocks([...doc.blocks.slice(0, selIndex + 1), copy, ...doc.blocks.slice(selIndex + 1)]);
    setSelected(copy.id);
  }
  function remove() {
    if (!sel) return;
    const list = doc.blocks.filter((b) => b.id !== sel.id);
    setBlocks(list);
    setSelected(list[Math.min(selIndex, list.length - 1)]?.id);
  }

  /**
   * A value typed in the inspector is committed on blur. Selecting another block re-renders the
   * inspector for that block before the blur would happen (and a drag's preventDefault stops the
   * blur altogether), so commit it here first, while it still applies to the block it was typed for.
   */
  function commitPendingEdit() {
    const a = document.activeElement;
    if (a instanceof HTMLInputElement && a.closest('.inspector')) a.blur();
  }

  // --- dragging handles ---
  function startDrag(e: PointerEvent, handle: Handle, b: Block) {
    commitPendingEdit();
    e.preventDefault();
    e.stopPropagation();
    const el = (e.currentTarget as HTMLElement).closest('.bblock') as HTMLElement;
    const box = strip.current!.getBoundingClientRect();
    const dur = b.kind === 'intervals' ? b.onS + b.offS : blockDurationS(b);
    const width = b.kind === 'intervals' ? el.getBoundingClientRect().width / b.repeat : el.getBoundingClientRect().width;
    drag.current = { handle, x: e.clientX, y: e.clientY, start: b, pxPerS: width / dur, pxPerPower: box.height / yMax, before: doc };
    setYFrozen(yMax);
    setSelected(b.id);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onDrag(e: PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dp = -(e.clientY - d.y) / d.pxPerPower;
    const pw = (p: number) => Math.round((p + dp) * 100) / 100;
    const b = d.start;
    let patch: Partial<Block> = {};
    if (d.handle === 'duration' && b.kind !== 'intervals') patch = { durationS: snapS(b.durationS + dx / d.pxPerS) };
    else if (d.handle === 'repeat' && b.kind === 'intervals') patch = { repeat: Math.round(b.repeat + dx / (d.pxPerS * (b.onS + b.offS))) };
    else if (d.handle === 'power' && b.kind === 'steady') patch = { power: pw(b.power) };
    else if (d.handle === 'power' && b.kind === 'intervals') patch = { onPower: pw(b.onPower) };
    else if (d.handle === 'from' && b.kind === 'ramp') patch = { from: pw(b.from) };
    else if (d.handle === 'to' && b.kind === 'ramp') patch = { to: pw(b.to) };
    updateBlock(b.id, patch, false);
  }
  function endDrag() {
    // One drag is one undo step, and a click on a handle that moves nothing is none.
    const before = drag.current?.before;
    if (before && JSON.stringify(before.blocks) !== JSON.stringify(doc.blocks)) setPast((p) => [...p.slice(-99), before]);
    drag.current = undefined;
    setYFrozen(undefined);
  }

  // --- keyboard on the strip ---
  function onKey(e: KeyboardEvent, b: Block, i: number) {
    const big = e.shiftKey;
    const focusAt = (j: number) => {
      const id = doc.blocks[j]?.id;
      if (!id) return;
      setSelected(id);
      requestAnimationFrame(() => (strip.current?.querySelector(`[data-block="${id}"]`) as HTMLElement | null)?.focus());
    };
    const bump = (p: number) => Math.round((p + (big ? 0.05 : 0.01) * (e.key === 'ArrowUp' ? 1 : -1)) * 100) / 100;
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        if (e.altKey) { move(dir); break; }
        if (!big) { focusAt(i + dir); break; }
        if (b.kind === 'intervals') updateBlock(b.id, { repeat: b.repeat + dir });
        else updateBlock(b.id, { durationS: b.durationS + dir * (b.durationS >= 60 ? 15 : 5) });
        break;
      }
      case 'ArrowUp':
      case 'ArrowDown':
        if (b.kind === 'steady') updateBlock(b.id, { power: bump(b.power) });
        else if (b.kind === 'ramp') updateBlock(b.id, { from: bump(b.from), to: bump(b.to) });
        else if (b.kind === 'intervals') updateBlock(b.id, { onPower: bump(b.onPower) });
        break;
      case 'Delete':
      case 'Backspace':
        remove();
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  // --- saving ---
  function save(): string | undefined {
    if (!doc.blocks.length) { setMessage('Add at least one block first.'); return; }
    const id = workoutId ?? newWorkoutId();
    saveWorkout(toWorkout(doc, id));
    setWorkoutId(id);
    setDirty(false);
    setMessage('Saved to your workouts.');
    history.replaceState(null, '', `#/build/edit/${encodeURIComponent(id)}`);
    return id;
  }
  function saveAndRide() {
    const id = save();
    if (id) navigateWithoutWarning(`#/ride/${encodeURIComponent(id)}`);
  }
  function exportZwo() {
    const slug = doc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workout';
    downloadFile(`${slug}.zwo`, toZwo(doc), 'application/xml');
  }

  const zones = zoneSeconds(segments);

  return (
    <>
      <div class="panel">
        <div class="row spread">
          <h2>{workoutId ? 'Edit workout' : 'New workout'}</h2>
          <a href="#/workouts">Back to workouts</a>
        </div>
        <div class="form wide">
          <label>
            Name
            <input type="text" value={doc.name} maxLength={80} data-testid="builder-name"
              onChange={(e) => change({ ...doc, name: (e.target as HTMLInputElement).value })} />
          </label>
          <label>
            Description
            <textarea rows={2} value={doc.description ?? ''} maxLength={500}
              onChange={(e) => change({ ...doc, description: (e.target as HTMLTextAreaElement).value })} />
          </label>
        </div>
        {!ftpW && <p class="warn">Set your FTP on the workouts page to see watts next to each % FTP.</p>}
      </div>

      <div class="panel">
        <div class="row palette" role="group" aria-label="Add a block">
          <span class="muted">Add:</span>
          {(Object.keys(KIND_LABEL) as BlockKind[]).map((k) => (
            <button key={k} onClick={() => add(k)}>+ {KIND_LABEL[k]}</button>
          ))}
          <span class="spacer" />
          <button onClick={undo} disabled={!past.length} title="Ctrl+Z">Undo</button>
        </div>

        <div class="bstrip" ref={strip} role="listbox" aria-label="Workout blocks" onPointerMove={onDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
          {doc.blocks.length === 0 && <p class="muted empty">No blocks yet. Add one above.</p>}
          {doc.blocks.map((b, i) => {
            const isSel = b.id === selected;
            const level = (p: number) => `${Math.min(100, (p / yMax) * 100)}%`;
            return (
              <div key={b.id} class={`bblock${isSel ? ' sel' : ''}`} style={{ flexGrow: blockDurationS(b) }} data-block={b.id} data-testid="builder-block"
                role="option" aria-selected={isSel} tabIndex={isSel || (!sel && i === 0) ? 0 : -1}
                aria-label={`${KIND_LABEL[b.kind]}, ${describe(b)}`}
                onPointerDown={() => { commitPendingEdit(); setSelected(b.id); }} onKeyDown={(e) => onKey(e, b, i)}>
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><BlockShape b={b} yMax={yMax} /></svg>
                {isSel && (b.kind === 'steady' || b.kind === 'intervals') && (
                  <div class="h h-power" style={{ bottom: level(b.kind === 'steady' ? b.power : b.onPower) }} data-testid="handle-power"
                    onPointerDown={(e) => startDrag(e as PointerEvent, 'power', b)} title="Drag to change power" />
                )}
                {isSel && b.kind === 'ramp' && (
                  <>
                    <div class="h h-knob left" style={{ bottom: level(b.from) }} data-testid="handle-from" onPointerDown={(e) => startDrag(e as PointerEvent, 'from', b)} title="Drag to change start power" />
                    <div class="h h-knob right" style={{ bottom: level(b.to) }} data-testid="handle-to" onPointerDown={(e) => startDrag(e as PointerEvent, 'to', b)} title="Drag to change end power" />
                  </>
                )}
                {isSel && (
                  <div class="h h-dur" data-testid="handle-duration"
                    onPointerDown={(e) => startDrag(e as PointerEvent, b.kind === 'intervals' ? 'repeat' : 'duration', b)}
                    title={b.kind === 'intervals' ? 'Drag to add or remove repeats' : 'Drag to change length'} />
                )}
              </div>
            );
          })}
        </div>
        <p class="muted small">
          Tap a block to select it, then drag its top to change power and its right edge to change length. Keyboard: ←/→ select,
          Shift+←/→ length, ↑/↓ power (Shift for 5%), Alt+←/→ move, Delete removes.
        </p>

        {sel && (
          <div class="inspector" data-testid="inspector" key={sel.id}>
            <h3>{KIND_LABEL[sel.kind]} <span class="muted">· {describe(sel)}</span></h3>
            <div class="form">
              {sel.kind !== 'intervals' && <DurationInput label="Length" valueS={sel.durationS} testId="in-duration" onCommit={(s) => updateBlock(sel.id, { durationS: s })} />}
              {sel.kind === 'steady' && <PowerInput label="Power" value={sel.power} ftpW={ftpW} testId="in-power" onCommit={(p) => updateBlock(sel.id, { power: p })} />}
              {sel.kind === 'ramp' && (
                <>
                  <PowerInput label="Start power" value={sel.from} ftpW={ftpW} testId="in-from" onCommit={(p) => updateBlock(sel.id, { from: p })} />
                  <PowerInput label="End power" value={sel.to} ftpW={ftpW} testId="in-to" onCommit={(p) => updateBlock(sel.id, { to: p })} />
                </>
              )}
              {sel.kind === 'intervals' && (
                <>
                  <label>
                    Repeats
                    <input type="number" min={1} max={50} step={1} value={sel.repeat} data-testid="in-repeat"
                      onChange={(e) => {
                        const box = e.target as HTMLInputElement;
                        const n = numberIn(box.value);
                        if (n === undefined) box.value = String(sel.repeat); // a cleared box is not 1 repeat
                        else updateBlock(sel.id, { repeat: n });
                      }} />
                  </label>
                  <DurationInput label="On length" valueS={sel.onS} testId="in-on" onCommit={(s) => updateBlock(sel.id, { onS: s })} />
                  <PowerInput label="On power" value={sel.onPower} ftpW={ftpW} testId="in-on-power" onCommit={(p) => updateBlock(sel.id, { onPower: p })} />
                  <DurationInput label="Off length" valueS={sel.offS} testId="in-off" onCommit={(s) => updateBlock(sel.id, { offS: s })} />
                  <PowerInput label="Off power" value={sel.offPower} ftpW={ftpW} testId="in-off-power" onCommit={(p) => updateBlock(sel.id, { offPower: p })} />
                </>
              )}
            </div>
            <div class="row">
              <button onClick={() => move(-1)} disabled={selIndex <= 0}>◀ Earlier</button>
              <button onClick={() => move(1)} disabled={selIndex >= doc.blocks.length - 1}>Later ▶</button>
              <button onClick={duplicate}>Duplicate</button>
              <button onClick={remove}>Delete block</button>
            </div>
          </div>
        )}
      </div>

      <div class="panel">
        <h2>Total {formatClock(total)}</h2>
        <div class="zones" data-testid="zone-summary">
          {zones.map((s, z) => s > 0 && (
            <div key={z} class="zone-row">
              <span class="swatch" style={{ background: z ? ZONE_COLORS[z] : '#3a4350' }} />
              <span>{ZONE_NAME[z]}</span>
              <span class="bar"><span style={{ width: `${(s / Math.max(1, total)) * 100}%`, background: z ? ZONE_COLORS[z] : '#3a4350' }} /></span>
              <span class="muted">{formatClock(s)}</span>
            </div>
          ))}
        </div>
        <div class="row">
          <button class="primary" onClick={save} disabled={!doc.blocks.length}>Save</button>
          <button onClick={saveAndRide} disabled={!doc.blocks.length}>Save &amp; ride</button>
          <button onClick={exportZwo} disabled={!doc.blocks.length}>Export .zwo</button>
          {dirty ? <span class="muted">Unsaved changes</span> : null}
          {message && <span class={message.startsWith('Saved') ? 'good' : 'warn'} data-testid="builder-message">{message}</span>}
        </div>
      </div>
    </>
  );
}
