function isSecret(key) {
  return key === "spoolmanKey" || /authorization|password|token|secret/i.test(key);
}

export function redact(value) {
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (!value || typeof value !== "object") return value;
  const copy = {};
  for (const [key, item] of Object.entries(value)) {
    if (isSecret(key)) copy[key] = item ? "[redacted]" : "";
    else copy[key] = redact(item);
  }
  return copy;
}

export function redactText(text, secrets) {
  let output = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 4) output = output.split(secret).join("[redacted]");
  }
  return output;
}
