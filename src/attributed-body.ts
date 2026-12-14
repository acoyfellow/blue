/**
 * Decodes the plain text payload from macOS Messages' `attributedBody` column
 * (Apple NSAttributedString typedstream binary blob).
 *
 * macOS 14/15 frequently leaves `message.text` NULL and stores the body only
 * inside `attributedBody`. This pure-TS decoder avoids any native ObjC bridge.
 */
export function decodeAttributedBody(blob: Uint8Array | Buffer | null | undefined): string | null {
  if (!blob || blob.length === 0) return null;
  const buf = blob instanceof Uint8Array ? blob : new Uint8Array(blob);

  // Locate the "NSString" marker inside the typedstream payload.
  const marker = [0x4e, 0x53, 0x53, 0x74, 0x72, 0x69, 0x6e, 0x67]; // "NSString"
  let idx = -1;
  outer: for (let i = 0; i <= buf.length - marker.length; i++) {
    for (let j = 0; j < marker.length; j++) {
      if (buf[i + j] !== marker[j]) continue outer;
    }
    idx = i + marker.length;
    break;
  }
  if (idx < 0) return null;

  // Find the '+' (0x2b) length prefix that precedes the UTF-8 string bytes.
  let plus = -1;
  const searchEnd = Math.min(buf.length, idx + 32);
  for (let i = idx; i < searchEnd; i++) {
    if (buf[i] === 0x2b) {
      plus = i;
      break;
    }
  }
  if (plus < 0 || plus + 1 >= buf.length) return null;

  let len = buf[plus + 1] ?? 0;
  let start = plus + 2;

  // typedstream extended integer length encoding:
  // 0x81 => 2-byte little-endian length, 0x82 => 4-byte little-endian length
  if (len === 0x81 && start + 2 <= buf.length) {
    len = (buf[start] ?? 0) | ((buf[start + 1] ?? 0) << 8);
    start += 2;
  } else if (len === 0x82 && start + 4 <= buf.length) {
    len =
      (buf[start] ?? 0) |
      ((buf[start + 1] ?? 0) << 8) |
      ((buf[start + 2] ?? 0) << 16) |
      ((buf[start + 3] ?? 0) << 24);
    start += 4;
  }

  if (len <= 0 || start + len > buf.length) return null;
  const text = new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(start, start + len));
  return text.trim() ? text : null;
}
