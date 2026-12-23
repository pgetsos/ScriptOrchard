export const magic: string, headerSize: number, tagSize: number;
export type Cost = { cost: number; block: number; lanes: number; salt: Buffer };
export type Header = Cost & {
  header: Buffer;
  piece: number;
  start: Buffer;
  size: number;
  check: Buffer;
};
export function keys(
  passphrase: string,
  cost: Cost,
): Promise<{ content: Buffer; check: Buffer }>;
export function checkOf(key: Buffer): Buffer;
export function nonce(start: Buffer, number: number, last: boolean): Buffer;
export function pieces(size: number, piece: number): number;
export function readHeader(bytes: Buffer): Header;
export function decrypt(
  file: string,
  passphrase: string,
  write?: (data: Buffer) => Promise<void>,
): Promise<{ size: number }>;
export function restore(
  file: string,
  folder: string,
  passphrase: string,
): Promise<{
  projects: number;
  versions: number;
  files: number;
  target: string;
  aside?: string;
}>;
