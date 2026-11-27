interface Props {
    label: string
    value: string
    sub?: string
}

export function KpiCard({ label, value, sub } : Props) {
    return (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                {label}
            </div>
            <div className="mt-1 text-xl whitespace-nowrap font-bold tabular-nums text-white">
                {value}
            </div>
            {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
        </div>
    )
}