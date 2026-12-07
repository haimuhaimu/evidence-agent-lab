import type { AgentRequest, ParsedRequest } from "../core/types";

const WINDOW_PATTERNS: Array<[RegExp, (match: RegExpMatchArray) => number]> = [
  [/半个月/, () => 15],
  [/(?:一|1)个?季度|近一季度/, () => 90],
];

// Capture empty and internally spaced values too, so malformed declarations
// cannot disappear into the default. Named windows end before later prose.
const EXPLICIT_DAY_WINDOW = /近(?!\s*(?:半个月|(?:一|1)个?季度))([^天近]*)天/g;

export function parseAgentRequest(request: AgentRequest): ParsedRequest {
  const clarificationNeeded = request.entityId.trim() ? [] : ["Choose a synthetic content object."];
  const namedDays = WINDOW_PATTERNS.map(([pattern, toDays]) => {
    const match = request.query.match(pattern);
    return match ? toDays(match) : undefined;
  }).filter((value): value is number => value !== undefined);
  const numericDays = Array.from(request.query.matchAll(EXPLICIT_DAY_WINDOW), (match) => {
    const value = match[1].trim();
    return /^\d+$/.test(value) ? Number(value) : undefined;
  });
  const explicitDays = numericDays.length > 0 ? numericDays[0] : namedDays[0];
  const invalidExplicitWindow = numericDays.some((days) => (
    days === undefined || !Number.isSafeInteger(days) || days < 1 || days > 180
  ));

  if (invalidExplicitWindow) {
    clarificationNeeded.push("Use a whole-number time window between 1 and 180 days.");
  } else if (new Set([...numericDays, ...namedDays]).size > 1) {
    clarificationNeeded.push("Choose one time window per request.");
  }

  return {
    entityId: request.entityId.trim(),
    query: request.query.trim(),
    days: explicitDays ?? 7,
    goal: /追投|放大|加预算|scale/i.test(request.query) ? "scale" : "diagnose",
    clarificationNeeded,
  };
}
