// Turn an AI message's narration ("Now let me search for files:") into a
// deterministic, high-level verb indicator that mirrors what tool execution
// is conceptually doing — "Searching…" while in-flight, "Searched." when
// done. Intentionally agnostic to the tool's type or its specific result.

type Forms = { ing: string; past: string };

const VERB_TABLE: Record<string, Forms> = {
  add: { ing: "Adding", past: "Added" },
  analyze: { ing: "Analyzing", past: "Analyzed" },
  build: { ing: "Building", past: "Built" },
  check: { ing: "Checking", past: "Checked" },
  close: { ing: "Closing", past: "Closed" },
  create: { ing: "Creating", past: "Created" },
  delete: { ing: "Deleting", past: "Deleted" },
  edit: { ing: "Editing", past: "Edited" },
  explore: { ing: "Exploring", past: "Explored" },
  fetch: { ing: "Fetching", past: "Fetched" },
  find: { ing: "Finding", past: "Found" },
  fix: { ing: "Fixing", past: "Fixed" },
  generate: { ing: "Generating", past: "Generated" },
  get: { ing: "Getting", past: "Got" },
  inspect: { ing: "Inspecting", past: "Inspected" },
  install: { ing: "Installing", past: "Installed" },
  list: { ing: "Listing", past: "Listed" },
  load: { ing: "Loading", past: "Loaded" },
  look: { ing: "Looking", past: "Looked" },
  make: { ing: "Making", past: "Made" },
  open: { ing: "Opening", past: "Opened" },
  plan: { ing: "Planning", past: "Planned" },
  read: { ing: "Reading", past: "Read" },
  remove: { ing: "Removing", past: "Removed" },
  run: { ing: "Running", past: "Ran" },
  save: { ing: "Saving", past: "Saved" },
  search: { ing: "Searching", past: "Searched" },
  set: { ing: "Setting", past: "Set" },
  start: { ing: "Starting", past: "Started" },
  stop: { ing: "Stopping", past: "Stopped" },
  test: { ing: "Testing", past: "Tested" },
  update: { ing: "Updating", past: "Updated" },
  verify: { ing: "Verifying", past: "Verified" },
  write: { ing: "Writing", past: "Wrote" },
};

// Trigger phrases that usually precede the action verb in model narration.
// Each is matched independently — combining them into one alternation makes
// the leftmost match (e.g. "now") consume the word that actually starts the
// real trigger ("let" in "now let me read…"), hiding the verb we wanted.
const TRIGGERS: RegExp[] = [
  /\blet me\s+(\w+)/gi,
  /\blet's\s+(\w+)/gi,
  /\bi'll\s+(\w+)/gi,
  /\bi am going to\s+(\w+)/gi,
  /\bi'm going to\s+(\w+)/gi,
  /\bi'm about to\s+(\w+)/gi,
  /\bi need to\s+(\w+)/gi,
  /\bi want to\s+(\w+)/gi,
  /\bi will\s+(\w+)/gi,
  /\bi should\s+(\w+)/gi,
  /\bnext,?\s+(\w+)/gi,
  /\bnow,?\s+(\w+)/gi,
  /\bfirst,?\s+(\w+)/gi,
  /\band\s+(\w+)/gi,
  /\bthen\s+(\w+)/gi,
  /\balso\s+(\w+)/gi,
];

type Hit = {
  pos: number;
  matchLen: number;
  verb: string;
  // "trigger" hits were introduced by a phrase like "let me X" and have a
  // clear object trailing the verb. "gerund" hits are fallback picks from
  // a bare -ing word somewhere in the narration (openers, unusual phrasing)
  // — the tail there is unreliable, so we render just the conjugated verb.
  mode: "trigger" | "gerund";
};

// Reverse map the table's -ing forms back to their base verb, so "by
// exploring the filesystem" in narrations without a trigger phrase can
// still be recognized → "explore".
const ING_TO_BASE: Record<string, string> = Object.fromEntries(
  Object.entries(VERB_TABLE).map(([base, forms]) => [
    forms.ing.toLowerCase(),
    base,
  ]),
);

// Map tool names to generic action verbs for models that don't narrate
// (Gemini Flash, some open-source). The verb is kept intentionally abstract
// — grep/glob both map to "search" rather than "grep"/"glob" so the label
// stays high-level and tool-type-agnostic.
const TOOL_VERB: Record<string, string> = {
  ls: "list",
  glob: "search",
  grep: "search",
  read_file: "read",
  write_file: "write",
  edit_file: "edit",
  execute: "run",
  get_weather: "check",
  write_todos: "plan",
};

export function toolVerb(toolName: string): string | null {
  const base = TOOL_VERB[toolName];
  return base && VERB_TABLE[base] ? base : null;
}

export function conjugate(
  verb: string,
  done: boolean,
): { text: string } | null {
  const forms = VERB_TABLE[verb];
  if (!forms) return null;
  const base = done ? forms.past : forms.ing;
  const suffix = done ? "." : "…";
  return { text: `${base}${suffix}` };
}

// Collect verb hits from trigger phrases ("let me X", "and X", etc.).
// Returned sorted by position; caller picks last (the real action usually
// comes at the END of the trigger chain — "Let me try X and search for
// files" → search, not try).
function collectTriggerHits(narration: string): Hit[] {
  const lower = narration.toLowerCase();
  const hits: Hit[] = [];
  for (const re of TRIGGERS) {
    for (const m of lower.matchAll(re)) {
      if (VERB_TABLE[m[1]]) {
        hits.push({
          pos: m.index ?? 0,
          matchLen: m[0].length,
          verb: m[1],
          mode: "trigger",
        });
      }
    }
  }
  hits.sort((a, b) => a.pos - b.pos);
  return hits;
}

// Fallback: scan gerunds ("I'll demonstrate thinking by exploring the
// filesystem and making decisions…"). Returned sorted by position; caller
// picks FIRST — the primary action tends to lead, with later gerunds being
// secondary (making, finding).
function collectGerundHits(narration: string): Hit[] {
  const lower = narration.toLowerCase();
  const hits: Hit[] = [];
  for (const m of lower.matchAll(/\b(\w+ing)\b/g)) {
    const base = ING_TO_BASE[m[1]];
    if (base) {
      hits.push({
        pos: m.index ?? 0,
        matchLen: m[0].length,
        verb: base,
        mode: "gerund",
      });
    }
  }
  hits.sort((a, b) => a.pos - b.pos);
  return hits;
}

function pickHit(narration: string): Hit | null {
  const triggers = collectTriggerHits(narration);
  if (triggers.length) return triggers[triggers.length - 1];
  const gerunds = collectGerundHits(narration);
  if (gerunds.length) return gerunds[0];
  return null;
}

export function extractVerb(text: string): string | null {
  if (!text) return null;
  return pickHit(text)?.verb ?? null;
}

// Pull the object phrase that follows the verb, up to the next clause end
// (colon/period/etc.). Preserves original casing. Truncates if too long.
function extractObject(narration: string, hit: Hit): string {
  const start = hit.pos + hit.matchLen;
  const tail = narration.slice(start);
  const endMatch = tail.match(/[:;.?!]/);
  const endIdx = endMatch?.index ?? tail.length;
  let object = tail.slice(0, endIdx).trim();
  object = object.replace(/^,\s*/, "").replace(/,\s*$/, "").trim();
  const MAX = 48;
  if (object.length > MAX) object = object.slice(0, MAX - 1).trimEnd() + "…";
  return object;
}

// Returns null when no recognized verb is found — caller should omit the
// status line entirely rather than show a generic "Done." / "Working…"
// fallback for unrecognized narration (e.g. the opener "I'll demonstrate
// interleaved thinking by exploring…").
export function verbStatus(
  narration: string,
  done: boolean,
): { text: string } | null {
  if (!narration) return null;
  const hit = pickHit(narration);
  if (!hit) return null;
  const forms = VERB_TABLE[hit.verb];
  const base = done ? forms.past : forms.ing;
  const suffix = done ? "." : "…";
  // Gerund-mode hits don't have a reliable object trailing the verb (it's
  // an incidental "-ing" word somewhere in the sentence), so render just
  // the conjugated verb.
  const object = hit.mode === "trigger" ? extractObject(narration, hit) : "";
  return { text: object ? `${base} ${object}${suffix}` : `${base}${suffix}` };
}
