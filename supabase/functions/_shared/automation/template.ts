/** Message templates. Plain text: the only format Meta documents for private replies. */

export const TEMPLATE_VARIABLES = {
  product_name: "Product name",
  product_code: "Product code",
  price: "Listed price",
  retailer: "Retailer",
  affiliate_url: "Affiliate link",
  affiliate_disclosure: "Affiliate disclosure",
} as const;
export type TemplateVariable = keyof typeof TEMPLATE_VARIABLES;
export type TemplateValues = Partial<Record<TemplateVariable, string>>;

export const AFFILIATE_DISCLOSURE = "Affiliate link — we may earn a commission.";

export const DEFAULT_PRIVATE_REPLY = `Hey! Thanks for your interest.
Product: {{product_name}}
Listed price: {{price}}
Shopping link: {{affiliate_url}}
{{affiliate_disclosure}}`;
export const DEFAULT_PUBLIC_REPLY = "Thanks for your comment! Check your DMs for the details.";

/** Meta's limit for a message, in UTF-8 bytes: ₹, Hindi and emoji take 3 or 4 each. */
export const MAX_DM_BYTES = 1000;
export const byteLength = (text: string) => new TextEncoder().encode(text).length;

const VARIABLE = /\{\{\s*([a-z_]+)\s*\}\}/gi;
const isVariable = (name: string): name is TemplateVariable =>
  Object.hasOwn(TEMPLATE_VARIABLES, name);

export function usedVariables(template: string): Set<string> {
  return new Set([...template.matchAll(VARIABLE)].map((match) => match[1]!.toLowerCase()));
}

/** Why a template can't be saved, or null. */
export function templateProblem(template: string): string | null {
  const unknown = [...usedVariables(template)].find((name) => !isVariable(name));
  if (unknown) return `{{${unknown}}} isn't a supported variable`;
  // Anything left over would be sent as it is.
  return /\{\{|\}\}/.test(template.replace(VARIABLE, ""))
    ? "A variable is written incorrectly. Use the form {{price}}"
    : null;
}

/**
 * Fills in the variables in one pass, so a product name that contains
 * {{price}} stays text. Missing values stay visible as variables.
 */
export function renderTemplate(template: string, values: TemplateValues): string {
  return template.replace(VARIABLE, (match, name: string) => {
    const key = name.toLowerCase();
    return (isVariable(key) ? values[key] : undefined) ?? match;
  });
}

export const containsUrl = (text: string) => /https?:|www\./i.test(text);

/** The variable, or the admin's own wording. */
export function hasDisclosure(template: string): boolean {
  if (usedVariables(template).has("affiliate_disclosure")) return true;
  return /\b(affiliate|commission)\b/i.test(template.replace(VARIABLE, ""));
}
