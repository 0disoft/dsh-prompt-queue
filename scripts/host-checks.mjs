export const baselineVersion = "0.3.0-rc.4";
export const checks = ["settings", "inputs", "recovery", "cancel", "legacy"];

export function hostRow(role) {
  return {
    role,
    version: "unknown",
    ...Object.fromEntries(checks.map((key) => [key, "not run"])),
    web: "unverified",
    desktop: "unverified",
  };
}

export function verifyWeb(row, exitCode, required) {
  if (exitCode !== 0 || !checks.every((key) => row[key] === "pass"))
    throw Error(row.role + " web checks failed or incomplete");
  if (!row.version || row.version === "unknown")
    throw Error("Missing DSH version");
  if (row.role === "candidate" && required && row.version === baselineVersion)
    throw Error("Support expansion requires a different candidate version");
  if (row.role === "baseline" && row.version !== baselineVersion)
    throw Error("Expected baseline DSH " + baselineVersion);
}

export function requireCandidate(engine, strict) {
  return (
    strict || (engine !== baselineVersion && engine !== ">=" + baselineVersion)
  );
}
