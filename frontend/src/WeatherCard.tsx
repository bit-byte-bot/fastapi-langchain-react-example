import { CloudIcon, DropletIcon, WindIcon } from "lucide-react";

export type WeatherArgs = { city?: string; units?: string };
export type WeatherResult = {
  city: string;
  temperature: number;
  units: string;
  condition: string;
  humidity: number;
  wind_mph: number;
};

export function WeatherCard({
  args,
  result,
  streaming,
}: {
  args: WeatherArgs;
  result?: WeatherResult;
  streaming: boolean;
}) {
  const city = result?.city ?? args.city ?? "…";
  const units = result?.units ?? args.units ?? "fahrenheit";
  const unit = units === "celsius" ? "°C" : "°F";

  return (
    <div className="relative overflow-hidden rounded-xl p-4 text-white shadow-md bg-gradient-to-br from-sky-400 to-cyan-300 min-w-[240px]">
      <div className="flex items-center gap-1 text-[11px] uppercase tracking-widest opacity-90">
        <CloudIcon className="size-3" />
        Weather {streaming ? "· streaming…" : ""}
      </div>
      <div className="text-xl font-semibold mt-1">{city}</div>
      {result ? (
        <>
          <div className="text-4xl font-bold mt-2">
            {result.temperature}
            <span className="text-lg ml-1">{unit}</span>
          </div>
          <div className="opacity-95">{result.condition}</div>
          <div className="flex gap-3 text-xs opacity-90 mt-2">
            <span className="flex items-center gap-1">
              <DropletIcon className="size-3" /> {result.humidity}%
            </span>
            <span className="flex items-center gap-1">
              <WindIcon className="size-3" /> {result.wind_mph} mph
            </span>
          </div>
        </>
      ) : (
        <div className="mt-3 text-sm opacity-90">Fetching {unit}…</div>
      )}
    </div>
  );
}
