// ==================== Value serialization (ArrayBuffer / Date) ====================

// Chunked ArrayBuffer -> base64. Avoids "Maximum call stack size exceeded"
// from spreading large byte arrays into String.fromCharCode.
export function abToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(
      null,
      bytes.subarray(i, Math.min(i + CHUNK, bytes.length)),
    );
  }
  return btoa(binary);
}

export function base64ToAb(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function encodeValue(value) {
  // Primitives are JSON-safe as-is.
  if (value === null || value === undefined) return value;
  const type = typeof value;
  if (type === "string" || type === "number" || type === "boolean")
    return value;
  // Tag non-JSON types so decodeValue() can rebuild them exactly.
  if (value instanceof Date)
    return { __xyzwType: "Date", value: value.toISOString() };
  if (value instanceof ArrayBuffer)
    return { __xyzwType: "ArrayBuffer", b64: abToBase64(value) };
  if (ArrayBuffer.isView(value)) {
    // Copy only the view's own range so shared backing buffers stay intact.
    const buffer = value.buffer.slice(
      value.byteOffset,
      value.byteOffset + value.byteLength,
    );
    return {
      __xyzwType: "TypedArray",
      ctor: value.constructor.name,
      b64: abToBase64(buffer),
    };
  }
  if (Array.isArray(value)) return value.map(encodeValue);
  if (type === "object") {
    const out = {};
    for (const key of Object.keys(value)) out[key] = encodeValue(value[key]);
    return out;
  }
  return value;
}
