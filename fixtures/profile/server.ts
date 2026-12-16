import { createServer } from "node:http";
import { createFixtureService } from "./api-fixture.ts";

const port = Number(process.argv[2] || 4173);
if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("Invalid port.");
const serve = createFixtureService();
createServer(async (request, response) => {
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > 1024 * 1024) { response.writeHead(413).end(); return; }
      chunks.push(bytes);
    }
    const body = chunks.length ? new Uint8Array(Buffer.concat(chunks)) : undefined;
    const fixture = await serve(new Request("http://localhost" + (request.url ?? "/"), { method: request.method, body }));
    response.writeHead(fixture.status, Object.fromEntries(fixture.headers));
    response.end(Buffer.from(await fixture.arrayBuffer()));
  } catch { response.writeHead(400).end(); }
}).listen(port, "127.0.0.1", () => console.log("Fixture: http://127.0.0.1:" + port + "/healthy"));
