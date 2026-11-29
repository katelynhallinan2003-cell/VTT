import { useState } from 'preact/hooks';

import { TOKEN_RING } from '../core/model';

const presets = Object.entries(TOKEN_RING).map(([name, color]) => ({ name, color }));

export function RingPicker({ value, dm, disabled, onChange }: { value: string; dm: boolean; disabled?: boolean; onChange: (color: string) => void }) {
  const choices = presets.filter(p => dm || p.name === 'Ally' || p.name === 'Player');
  const [custom, setCustom] = useState(false);
  const isCustom = custom || !choices.some(p => p.color === value);
  return <div class="field ring-picker">
    <span class="field-label">Ring</span>
    <div class="row wrap">{choices.map(p => <button class="btn small" disabled={disabled} aria-pressed={!isCustom && value === p.color}
      onClick={() => { setCustom(false); onChange(p.color); }}>
      <span class="ring-chip" style={{background:p.color}} />{p.name}</button>)}</div>
    <label class="ring-custom"><input type="color" aria-label="Custom ring colour" disabled={disabled} value={value}
      onInput={e => { setCustom(true); onChange(e.currentTarget.value); }} />Custom</label>
  </div>;
}
