/** Saves bytes or text as a file through the browser's download mechanism. */
export function downloadFile(name: string, data: Uint8Array | string, type = 'application/octet-stream'): void {
  const part: BlobPart = typeof data === 'string' ? data : (data.slice().buffer as ArrayBuffer);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([part], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** e.g. opencycle-2026-12-12-1830-easy-spin-20.fit (local time) */
export function rideFileName(startedAt: string, workoutName: string, ext: string): string {
  const d = new Date(startedAt);
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  const slug = workoutName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'ride';
  return `opencycle-${stamp}-${slug}.${ext}`;
}
