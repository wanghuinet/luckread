export function isTestEvidenceRef(ref) {
  if (typeof ref !== 'string') return false;
  const normalized = ref.replaceAll('\\\\', '/');
  return /\\.(test|spec)\\./i.test(normalized);
}
