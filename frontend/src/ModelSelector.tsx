import { useQuery } from "@tanstack/react-query";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type ModelsResponse = { models: string[]; default: string };

async function fetchModels(): Promise<ModelsResponse> {
  const res = await fetch("/api/models");
  if (!res.ok) throw new Error(`models ${res.status}`);
  return res.json();
}

export function ModelSelector({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (m: string) => void;
}) {
  const q = useQuery({ queryKey: ["models"], queryFn: fetchModels });
  const models = q.data?.models ?? [];
  const current = value ?? q.data?.default ?? "";

  return (
    <Select
      value={current || undefined}
      onValueChange={onChange}
      disabled={q.isLoading || models.length === 0}
    >
      <SelectTrigger size="sm" className="min-w-[220px] text-xs">
        <SelectValue
          placeholder={q.isLoading ? "Loading…" : "Select model"}
        />
      </SelectTrigger>
      <SelectContent>
        {models.map((m) => (
          <SelectItem key={m} value={m} className="text-xs">
            {m}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
