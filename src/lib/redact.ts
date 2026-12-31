/** Strip anything that looks like a credential from text before it is stored or shown. */
export function redact(text: string): string {
  return text
    .replace(/((?:api[-_]?key|apikey|x_cg_demo_api_key|api-key)=)[^&\s"']+/gi, "$1[redacted]")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/g, "$1[redacted]")
    .replace(/(alchemy\.com\/(?:data\/v1|v2)\/)[A-Za-z0-9_-]+/g, "$1[redacted]");
}
