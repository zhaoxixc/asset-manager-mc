export function parseAssetValues(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [value];
  }
}

export const macFieldLabels = {
  wiredMacs: '有线 MAC 地址',
  wirelessMacs: '无线 MAC 地址',
  bmcMacs: 'BMC MAC',
} as const;

export type MacField = keyof typeof macFieldLabels;

export function macFormatError(field: MacField): string {
  return `${macFieldLabels[field]}格式无效。例：B0:47:E9:4B:26:65、B0-47-E9-4B-26-65、B047E94B2665、B047.E94B.2665`;
}

export function normalizeMacAddress(value: string): string | null {
  const input = value.trim();
  if (!input) return '';
  const format = /^(?:[a-f\d]{12}|[a-f\d]{2}(?::[a-f\d]{2}){5}|[a-f\d]{2}(?:-[a-f\d]{2}){5}|[a-f\d]{4}(?:\.[a-f\d]{4}){2}|[a-f\d]{2}(?: +[a-f\d]{2}){5})$/i;
  return format.test(input) ? input.replace(/[:. -]/g, '').toUpperCase().replace(/(..)(?=.)/g, '$1:') : null;
}
