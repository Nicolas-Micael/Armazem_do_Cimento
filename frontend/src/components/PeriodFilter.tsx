// Filtro de período (atalhos + datas personalizadas), usado no painel e nos relatórios.
// O componente que o usa guarda o período; aqui só mostramos e avisamos as mudanças.
import type { Period } from "../api/dashboard";
import { PRESET_LABELS, presetPeriod, type PresetId } from "../lib/period";

interface Props {
  preset: PresetId;
  period: Period;
  onChange: (preset: PresetId, period: Period) => void;
}

export function PeriodFilter({ preset, period, onChange }: Props) {
  const invalid = preset === "custom" && (!period.from || !period.to || period.from > period.to);
  return (
    <>
      <div className="toolbar period-bar">
        <label className="inline-label">
          Período
          <select
            value={preset}
            onChange={(e) => {
              const next = e.target.value as PresetId;
              onChange(next, next === "custom" ? period : presetPeriod(next));
            }}
          >
            {(Object.keys(PRESET_LABELS) as PresetId[]).map((id) => (
              <option key={id} value={id}>
                {PRESET_LABELS[id]}
              </option>
            ))}
          </select>
        </label>
        {preset === "custom" && (
          <>
            <label className="inline-label">
              De
              <input type="date" value={period.from} onChange={(e) => onChange(preset, { ...period, from: e.target.value })} />
            </label>
            <label className="inline-label">
              Até
              <input type="date" value={period.to} onChange={(e) => onChange(preset, { ...period, to: e.target.value })} />
            </label>
          </>
        )}
      </div>
      {invalid && <p className="alert alert-error">A data inicial não pode ser depois da data final.</p>}
    </>
  );
}
