import { ToolkitError } from "../mssql/connection";

export const presets = ["30m", "1h", "4h", "12h", "24h", "today", "yesterday", "7d", "30d", "custom"] as const;
export type Preset = typeof presets[number];

export interface Range { from: Date; to: Date }

const minutes: Partial<Record<Preset, number>> = { "30m": 30, "1h": 60, "4h": 240, "12h": 720, "24h": 1440, "7d": 10080, "30d": 43200 };

function localMidnight(now: Date, dayOffset: number) {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset);
}

// custom values come from <input type="datetime-local"> and are interpreted in local time.
export function rangeFor(preset: unknown, now: Date, custom?: { from?: unknown; to?: unknown }): Range {
    if (preset === "today") return { from: localMidnight(now, 0), to: now };
    if (preset === "yesterday") return { from: localMidnight(now, -1), to: localMidnight(now, 0) };
    if (preset === "custom") {
        const parse = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)
            ? new Date(value) : new Date(NaN);
        const from = parse(custom?.from), to = parse(custom?.to);
        if (!(from.getTime() < to.getTime())) throw new ToolkitError("Zeitraum ungültig.");
        return { from, to };
    }
    const span = typeof preset === "string" ? minutes[preset as Preset] : undefined;
    if (!span) throw new ToolkitError("Zeitraum ungültig.");
    return { from: new Date(now.getTime() - span * 60_000), to: now };
}

export function sqlTime(date: Date) {
    if (!Number.isFinite(date.getTime())) throw new ToolkitError("Zeitraum ungültig.");
    return `CAST(N'${date.toISOString().replace("T", " ").replace("Z", " +00:00")}' AS datetimeoffset(3))`;
}
