type Partial = { city?: string; units?: string };
type Result = {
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
  args: Partial;
  result?: Result;
  streaming: boolean;
}) {
  const city = result?.city ?? args.city ?? "…";
  const units = result?.units ?? args.units ?? "fahrenheit";
  const unit = units === "celsius" ? "°C" : "°F";

  return (
    <div
      style={{
        borderRadius: 16,
        padding: 16,
        background: "linear-gradient(135deg,#4facfe 0%,#00f2fe 100%)",
        color: "white",
        boxShadow: "0 6px 20px rgba(0,0,0,0.15)",
        minWidth: 240,
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div style={{ fontSize: 12, opacity: 0.85, letterSpacing: 1 }}>
        WEATHER {streaming ? "· streaming…" : ""}
      </div>
      <div style={{ fontSize: 22, fontWeight: 600, marginTop: 4 }}>{city}</div>
      {result ? (
        <>
          <div style={{ fontSize: 44, fontWeight: 700, marginTop: 8 }}>
            {result.temperature}
            <span style={{ fontSize: 20, marginLeft: 2 }}>{unit}</span>
          </div>
          <div style={{ opacity: 0.95 }}>{result.condition}</div>
          <div style={{ fontSize: 12, opacity: 0.85, marginTop: 6 }}>
            Humidity {result.humidity}% · Wind {result.wind_mph} mph
          </div>
        </>
      ) : (
        <div style={{ marginTop: 12, fontSize: 14, opacity: 0.9 }}>
          Fetching {unit}…
        </div>
      )}
    </div>
  );
}
