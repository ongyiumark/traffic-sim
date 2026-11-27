interface Props {
    label: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    unit?: string;
    onChange: (value: number) => void;
}

export function SliderField({ label, value, min, max, step = 1, unit = "", onChange } : Props) {
    return (
        <label className="block text-sm">
            <div className="flex justify-between">
                <span className="text-slate-300">{label}</span>
                <span className="font-mono tabular-nums text-emerald-400">{value}{unit}</span>
            </div>
            <input 
                type="range" 
                min={min} max={max} step={step} value={value}
                onChange={(e) => onChange(Number(e.target.value))}
                className="mt-1 w-full accent-emerald-600"
            />
        </label>
    )
}