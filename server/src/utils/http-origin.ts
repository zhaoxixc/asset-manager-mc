export function httpOrigin(value: string): string {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.origin;
  } catch { /* 无有效的站点地址时不拼接链接。 */ }
  return '';
}
