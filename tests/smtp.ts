import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";

/** A mail server on this computer that keeps what it gets and sends nothing. */
export async function mailbox(
  options: { refuse?: string; auth?: string; tls?: boolean } = {},
) {
  const messages: { from: string; to: string[]; raw: string }[] = [];
  const said: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.write("220 stub\r\n");
    let rest = "",
      data = false,
      from = "",
      to: string[] = [];
    socket.on("data", (part) => {
      rest += part;
      for (;;) {
        const end = rest.indexOf(data ? "\r\n.\r\n" : "\r\n");
        if (end < 0) return;
        const line = rest.slice(0, end);
        rest = rest.slice(end + (data ? 5 : 2));
        if (data) {
          messages.push({ from, to, raw: line });
          data = false;
          to = [];
          socket.write("250 kept\r\n");
          continue;
        }
        said.push(line);
        const word = line.slice(0, 4).toUpperCase();
        if (word === "EHLO")
          socket.write(
            "250-stub\r\n" +
              (options.tls ? "250-STARTTLS\r\n" : "") +
              "250 AUTH PLAIN\r\n",
          );
        else if (word === "STAR") socket.write("454 not today\r\n");
        else if (word === "AUTH")
          socket.write(
            line.endsWith(" " + options.auth)
              ? "235 welcome\r\n"
              : "535 not you\r\n",
          );
        else if (
          word === "RCPT" &&
          options.refuse &&
          line.includes(options.refuse)
        )
          socket.write("550 " + options.refuse + " is unknown here\r\n");
        else if (word === "DATA") {
          data = true;
          socket.write("354 go on\r\n");
        } else if (word === "QUIT") socket.end("221 bye\r\n");
        else {
          if (word === "MAIL") from = line;
          if (word === "RCPT") to.push(line);
          socket.write("250 fine\r\n");
        }
      }
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    port: (server.address() as AddressInfo).port,
    messages,
    /** Everything the other side said, line by line. */
    said,
    stop() {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
/** Undoes the encoding for lines that are long or not in English. */
export function plainText(raw: string) {
  const at = raw.indexOf("\r\n\r\n"),
    head = raw.slice(0, at),
    body = raw.slice(at + 4);
  if (/transfer-encoding: base64/i.test(head))
    return Buffer.from(body, "base64").toString();
  if (!/transfer-encoding: quoted-printable/i.test(head)) return body;
  const bytes = body
    .replace(/=\r\n/g, "")
    .replace(/=([\dA-F]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
  return Buffer.from(bytes, "latin1").toString();
}
