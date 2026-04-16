import type { FC } from "react";

import { WeatherCard, type WeatherArgs, type WeatherResult } from "../WeatherCard";

export type RichRendererProps<Args = unknown, Result = unknown> = {
  args: Args;
  result?: Result;
  streaming: boolean;
};

// Only genuine "answer widgets" live here — UI artifacts that ARE the response
// (weather card, chart, etc.). Process tools (read_file, execute, grep, ...)
// funnel through ActivitySummary. write_todos has its own pinned panel.
const registry: Record<string, FC<RichRendererProps>> = {
  get_weather: WeatherCard as unknown as FC<RichRendererProps>,
};

export function getRichRenderer(name: string) {
  return registry[name];
}

export type { WeatherArgs, WeatherResult };
