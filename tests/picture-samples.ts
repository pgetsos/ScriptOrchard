// Tiny real pictures, 4 by 2 pixels, and the data that cameras add to them.

const file = (text: string) => Buffer.from(text, "base64");
export const samples = {
  jpeg: file(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAACAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwBwAAAAwB0FFFFcMt2dq2P/2Q==",
  ),
  webp: file(
    "UklGRjwAAABXRUJQVlA4IDAAAACwAQCdASoEAAIABABoJagCdLoAAAAAAM3TWcGXB2Q93v7HkVRV82jNPlslxRkAAAA=",
  ),
  gif: file(
    "R0lGODlhBAACAIEAAMh4KAAA/wAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh/gZTRUNSRVQALAAAAAAEAAIAAAgIAAMAGEgQQEAAIfkEAQAAAQAsAAAAAAQAAgCBAAAAAAAAAAAAAAAACAcAAQgcKDAgADs=",
  ),
};
/** Camera data: how it was held, and a note that must not get out. */
export function cameraData(orientation: number, secret = "SECRET 52.37 4.89") {
  const data = Buffer.alloc(38 + secret.length);
  data.write("II*\0", 0, "latin1");
  data.writeUInt32LE(8, 4);
  data.writeUInt16LE(2, 8);
  const entry = (
    at: number,
    tag: number,
    type: number,
    n: number,
    v: number,
  ) => {
    data.writeUInt16LE(tag, at);
    data.writeUInt16LE(type, at + 2);
    data.writeUInt32LE(n, at + 4);
    data.writeUInt32LE(v, at + 8);
  };
  entry(10, 0x10e, 2, secret.length, 38);
  entry(22, 0x112, 3, 1, orientation);
  data.write(secret, 38, "latin1");
  return data;
}
function segment(marker: number, data: Buffer) {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
}
/** A photo as a phone writes it, with everything it knows. */
export const photo = (orientation = 6) =>
  Buffer.concat([
    samples.jpeg.subarray(0, 20),
    segment(
      0xe1,
      Buffer.concat([Buffer.from("Exif\0\0"), cameraData(orientation)]),
    ),
    segment(0xe1, Buffer.from("http://ns.adobe.com/xap/1.0/\0<x>SECRET</x>")),
    segment(0xed, Buffer.from("Photoshop 3.0\0SECRET")),
    segment(0xe2, Buffer.from("ICC_PROFILE\0\x01\x01COLOURS")),
    segment(0xe2, Buffer.from("MPF\0SECRET")),
    segment(0xfe, Buffer.from("SECRET comment")),
    samples.jpeg.subarray(20),
    Buffer.from("SECRET video behind the picture"),
  ]);
