// Minimal ambient types for the parts of bun:ffi the daemon uses (no bun-types dependency).
declare module "bun:ffi" {
  export const FFIType: { readonly i32: number; readonly u32: number; readonly u64: number; readonly ptr: number };
  export function ptr(view: ArrayBufferView): number;
  export function dlopen<T extends Record<string, { args: number[]; returns: number }>>(
    path: string,
    symbols: T,
  ): { symbols: { [K in keyof T]: (...args: Array<number | bigint>) => number } };
}
