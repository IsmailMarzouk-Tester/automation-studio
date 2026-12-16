import { randomUUID } from "node:crypto";
import { fixtureResponse } from "./fixture.ts";

// A separate store per attempt keeps concurrent suites and retries independent.
export function createFixtureService() {
  const records = new Map<string, { id: string; name: string }>();
  return async function respond(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const [, version, section, ...rest] = url.pathname.split("/");
    const id = rest.at(-1) ?? "";
    const key = (value: string) => version + "/" + value;
    if (version === "healthy" || version === "broken") {
      if (section === "records" && rest.length === 1 && request.method === "GET") {
        const item = records.get(key(id));
        if (!item) return new Response(null, { status: 404 });
        const escaped = item.name.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
        const displayed = version === "broken" ? "Original" : escaped;
        return new Response('<!doctype html><html><head><title>Profile record</title></head><body><h1 data-testid="record-name">' + displayed + "</h1></body></html>", { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      if (section === "api" && rest[0] === "records") {
        if (rest.length === 1 && request.method === "POST") {
          const payload: unknown = await request.json().catch(() => null);
          if (!payload || typeof payload !== "object" || !("name" in payload) || typeof payload.name !== "string") return Response.json({ error: "name required" }, { status: 400 });
          const item = { id: randomUUID(), name: payload.name };
          records.set(key(item.id), item);
          return Response.json(item, { status: 201, headers: { "x-fixture": "profile" } });
        }
        const item = records.get(key(id));
        if (rest.length !== 2 || !item) return Response.json({ error: "missing" }, { status: 404 });
        if (request.method === "DELETE") {
          records.delete(key(id));
          return new Response(null, { status: 204 });
        }
        if (request.method === "GET") return Response.json(item);
      }
      if (section === "graphql" && !rest.length && request.method === "POST") {
        const operation = await request.json();
        if (operation?.operationName !== "Profile" || operation?.query !== "query Profile($id: ID!) { profile(id: $id) { id name } }") return Response.json({ errors: [{ message: "Unknown fixture operation" }] });
        const item = records.get(key(operation.variables?.id));
        return Response.json({ data: { profile: item ? { ...item, name: version === "broken" ? "Original" : item.name } : null } });
      }
    }
    const page = fixtureResponse(request.url);
    return new Response(page.body, { status: page.status, headers: { "content-type": page.contentType } });
  };
}
