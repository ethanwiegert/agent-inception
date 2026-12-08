export const HEX_COLOR_RE = /^#[0-9a-f]{6}$/;

const CONTROL_AND_BIDI_RE = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu;
const ENTRY_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 '_-]*$/;

export function plainText(raw: string): string {
  return raw.replace(CONTROL_AND_BIDI_RE, " ").replace(/\s+/g, " ").trim();
}

export function cleanText(value: unknown, fieldName: string, maxLength: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new Error(`${fieldName} must be text.`);
  const cleaned = plainText(value);
  if (cleaned.length > maxLength) {
    throw new Error(`${fieldName} can be at most ${maxLength} characters.`);
  }
  return cleaned;
}

export function cleanName(value: unknown, maxLength: number): string {
  const normalized = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (/^\d+$/.test(normalized)) throw new Error("A name needs a letter; plain numbers are ids.");
  if (normalized in Object.prototype) {
    throw new Error(`"${normalized}" is a reserved word; pick another name.`);
  }
  if (!normalized || normalized.length > maxLength || !ENTRY_NAME_RE.test(normalized)) {
    throw new Error(
      `A name is 1-${maxLength} characters: letters, digits, spaces, ' _ -, starting with a ` +
        "letter or digit.",
    );
  }
  return normalized;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function onlyAllowedKeys(
  obj: Record<string, unknown>,
  allowedKeys: readonly string[],
  context: string,
): void {
  const unexpected = Object.keys(obj).find((key) => !allowedKeys.includes(key));
  if (unexpected !== undefined) {
    throw new Error(
      `${context}: unknown field "${unexpected}". Fields: ${allowedKeys.join(", ")}.`,
    );
  }
}

export function numberInRange(
  value: unknown,
  min: number,
  max: number,
  context: string,
): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${context} must be a number from ${min} to ${max}.`);
  }
  return value;
}

export function parseHexColor(hex: string): number {
  return parseInt(hex.slice(1), 16);
}

export function articleFor(word: string): string {
  return `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
}

export function formatCountMap(counts: Map<string, number>): string {
  return [...counts].map(([name, count]) => `${count} ${name}`).join(", ");
}
