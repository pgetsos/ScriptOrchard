// Small S3 and WebDAV services inside the test process. The S3 one checks
// signatures from the request as it arrived, without the code under test.
import { createHash, createHmac } from "node:crypto";
import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

type Fault = "cut" | number | undefined;
type Handler = (
  req: IncomingMessage,
  res: ServerResponse,
  body: Buffer,
) => unknown;

async function start(handler: Handler) {
  const stub = {
    url: "",
    files: new Map<string, Buffer>(),
    requests: [] as string[],
    /** Makes requests fail: an answer with this status, or a lost connection. */
    fault: (_request: string): Fault => undefined,
    close: async () => {},
  };
  const server = createServer(async (req, res) => {
    const line = `${req.method} ${req.url}`;
    stub.requests.push(line);
    const fault = stub.fault(line);
    if (fault === "cut") {
      // In the middle of the file, if there is one.
      if (Number(req.headers["content-length"])) await once(req, "data");
      return req.socket.destroy();
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    if (fault)
      return res.writeHead(fault, { location: "http://127.0.0.1:1/" }).end();
    await handler(req, res, Buffer.concat(chunks));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  stub.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stub.close = async () => {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  };
  return stub;
}
const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

export const s3Keys = {
  keyId: "ORCHARDTESTKEY",
  secret: "throwaway/secret+for=the-stub",
};
export async function s3Stub({
  bucket = "copies",
  region = "test-1",
  pageSize = 2,
} = {}) {
  const uploads = new Map<string, Map<number, Buffer>>();
  const hex = (data: string | Buffer) =>
    createHash("sha256").update(data).digest("hex");
  /** Why the signature is wrong, as an S3 error code. */
  function wrong(req: IncomingMessage, body: Buffer) {
    const match =
      /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request,SignedHeaders=([^,]+),Signature=([0-9a-f]{64})$/.exec(
        req.headers.authorization ?? "",
      );
    if (!match) return "AccessDenied";
    const [, keyId, date, where, names, signature] = match;
    if (keyId !== s3Keys.keyId) return "InvalidAccessKeyId";
    if (where !== region) return "AuthorizationHeaderMalformed";
    if (req.headers["x-amz-content-sha256"] !== hex(body))
      return "XAmzContentSHA256Mismatch";
    for (const needed of ["host", "x-amz-content-sha256", "x-amz-date"])
      if (!names.split(";").includes(needed)) return "AccessDenied";
    const [path, query = ""] = req.url!.split("?");
    const canonical = [
      req.method,
      path,
      query.split("&").sort().join("&"),
      ...names.split(";").map((name) => `${name}:${req.headers[name]}`),
      "",
      names,
      hex(body),
    ].join("\n");
    let key: string | Buffer = "AWS4" + s3Keys.secret;
    for (const step of [date, region, "s3", "aws4_request"])
      key = createHmac("sha256", key).update(step).digest();
    const text = `AWS4-HMAC-SHA256\n${req.headers["x-amz-date"]}\n${date}/${region}/s3/aws4_request\n${hex(canonical)}`;
    const expected = createHmac("sha256", key).update(text).digest("hex");
    return expected === signature ? undefined : "SignatureDoesNotMatch";
  }
  const stub = await start((req, res, body) => {
    const fail = (status: number, code: string) =>
      res
        .writeHead(status, { "content-type": "application/xml" })
        .end(
          `<?xml version="1.0"?><Error><Code>${code}</Code><Message>${escape(String(req.headers.authorization))}</Message><AWSAccessKeyId>${s3Keys.keyId}</AWSAccessKeyId></Error>`,
        );
    const refused = wrong(req, body);
    if (refused) return fail(403, refused);
    const url = new URL(req.url!, "http://stub");
    let path = decodeURIComponent(url.pathname);
    // Path style has the bucket in the path, the other style in the name.
    if (req.headers.host!.startsWith(bucket + ".")) path = `/${bucket}${path}`;
    if (!path.startsWith(`/${bucket}/`)) return fail(404, "NoSuchBucket");
    const key = path.slice(bucket.length + 2),
      query = url.searchParams;
    const { files } = stub;
    const upload = query.get("uploadId");
    if (req.method === "POST" && query.has("uploads")) {
      const id = `upload/${uploads.size}+=`;
      uploads.set(id, new Map());
      return res.end(
        `<InitiateMultipartUploadResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`,
      );
    }
    if (upload) {
      const parts = uploads.get(upload);
      if (!parts) return fail(404, "NoSuchUpload");
      if (req.method === "PUT") {
        parts.set(Number(query.get("partNumber")), body);
        return res.writeHead(200, { etag: `"${hex(body)}"` }).end();
      }
      uploads.delete(upload);
      if (req.method === "DELETE") return res.writeHead(204).end();
      const named = [
        ...body
          .toString()
          .matchAll(/<PartNumber>(\d+)<\/PartNumber><ETag>&quot;(\w+)&quot;</g),
      ];
      const list = named.map(([, number, tag]) => {
        const part = parts.get(Number(number));
        return part && hex(part) === tag ? part : undefined;
      });
      // Real services report this after they answered with 200.
      if (list.includes(undefined) || list.length !== parts.size)
        return res.end("<Error><Code>InvalidPart</Code></Error>");
      files.set(key, Buffer.concat(list as Buffer[]));
      return res.end(
        "<CompleteMultipartUploadResult><ETag>x</ETag></CompleteMultipartUploadResult>",
      );
    }
    if (req.method === "PUT") {
      files.set(key, body);
      return res.writeHead(200, { etag: `"${hex(body)}"` }).end();
    }
    if (req.method === "DELETE") {
      files.delete(key);
      return res.writeHead(204).end();
    }
    if (!key && query.get("list-type") === "2") {
      const prefix = query.get("prefix") ?? "";
      const all = [...files.keys()].filter((x) => x.startsWith(prefix)).sort();
      const from = Number(query.get("continuation-token")?.slice(5) ?? 0),
        next = from + pageSize;
      return res.end(
        `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>${next < all.length}</IsTruncated>${all
          .slice(from, next)
          .map(
            (x) =>
              `<Contents><Key>${escape(x)}</Key><Size>${files.get(x)!.length}</Size></Contents>`,
          )
          .join(
            "",
          )}${next < all.length ? `<NextContinuationToken>next=${next}</NextContinuationToken>` : ""}</ListBucketResult>`,
      );
    }
    const file = files.get(key);
    if (!file) return res.writeHead(404).end();
    res.writeHead(200, { "content-length": file.length });
    res.end(req.method === "HEAD" ? undefined : file);
  });
  return Object.assign(stub, { bucket, region, uploads });
}

export const davUser = { user: "orchard", password: "throwaway dav password" };
export async function davStub() {
  const folders = new Set(["/dav/"]);
  const stub = await start((req, res, body) => {
    const { user, password } = davUser;
    const expected =
      "Basic " + Buffer.from(`${user}:${password}`).toString("base64");
    if (req.headers.authorization !== expected)
      return res.writeHead(401).end("who are you");
    const { files } = stub,
      path = decodeURIComponent(req.url!);
    const parent = path.slice(0, path.lastIndexOf("/") + 1);
    if (req.method === "MKCOL") {
      if (folders.has(path)) return res.writeHead(405).end();
      if (!folders.has(path.replace(/[^/]+\/$/, "")))
        return res.writeHead(409).end();
      folders.add(path);
      return res.writeHead(201).end();
    }
    if (req.method === "PROPFIND") {
      if (!folders.has(path)) return res.writeHead(404).end();
      const inside = [...files.keys()].filter((x) => x.startsWith(path));
      // Prefixes differ between services.
      return res
        .writeHead(207)
        .end(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>${encodeURI(path)}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>${inside
            .map(
              (x) =>
                `<d:response><d:href>${escape(encodeURI(x))}</d:href><d:propstat><d:prop><d:getcontentlength>${files.get(x)!.length}</d:getcontentlength><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`,
            )
            .join("")}</d:multistatus>`,
        );
    }
    if (req.method === "PUT") {
      if (!folders.has(parent)) return res.writeHead(409).end();
      files.set(path, body);
      return res.writeHead(201).end();
    }
    const file = files.get(path);
    if (!file) return res.writeHead(404).end();
    if (req.method === "DELETE") files.delete(path);
    if (req.method === "MOVE") {
      const to = new URL(String(req.headers.destination));
      if (to.origin !== stub.url) return res.writeHead(502).end();
      files.delete(path);
      files.set(decodeURIComponent(to.pathname), file);
    }
    res.writeHead(req.method === "GET" ? 200 : 204);
    res.end(req.method === "GET" ? file : undefined);
  });
  return Object.assign(stub, { folders });
}
