export function WallHeight({ value, onChange }: { value: number | undefined; onChange: (feet: number) => void }) {
  return <div class="wall-height">
    <label class="numf">Height
      <input type="number" aria-label="Wall height in feet" min={0} max={1000} step={1}
        value={value || ''} placeholder={value === undefined ? 'Mixed' : 'Max'}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        onBlur={e => {
          const input = e.currentTarget;
          if (Number.isFinite(input.valueAsNumber)) {
            const feet = Math.max(0, Math.min(1000, Math.round(input.valueAsNumber)));
            input.value = feet ? String(feet) : '';
            if (feet !== value) onChange(feet);
          } else input.value = value ? String(value) : '';
        }} /> {value !== 0 && <span class="unit">ft</span>}
    </label>
    <div class="wall-height-presets" aria-label="Wall height presets">
      {[0, 5, 10, 15, 20].map(feet => <button type="button" key={feet} class={'chip' + (value === feet ? ' on' : '')}
        aria-pressed={value === feet} title={feet ? `${feet} ft` : 'Max — extends to any height'}
        onClick={() => { if (feet !== value) onChange(feet); }}>{feet || 'Max'}</button>)}
    </div>
  </div>;
}
