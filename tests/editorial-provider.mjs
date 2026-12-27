// Test-only Auth/PostgREST substitute. No app imports, real credentials, or
// configurable database targets. SQL executes under the actual service_role.
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";

export const operatorId = randomUUID();
const encode = (data) => Buffer.from(JSON.stringify(data)).toString("base64url");
const secret = () => randomBytes(32).toString("base64url");
const benefits = ["release.member.access", "release.premium.access", "creator.studio.access", "creator.review.submit"];
const levels = new Map([
  ["operator", 0],
  ["ordinary", 0],
  ["member", 1],
  ["insider", 2],
  ["creator", 3],
  ["contributor", 4],
]);

// Pass all request values as a single encoded JSON value on stdin. Only
// fixed SQL statements are selected by the routes below. Check the marker
// before every operation, even if the cluster restarts during a test.
// Each worker keeps one connection open, as a real service does. An error ends its worker.
const idle = [];
const workers = new Set();
function worker() {
  const db = spawn(
    "psql",
    ["-X", "-qAtw", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-p", "56432", "-U", "postgres", "-d", "editorial_test"],
    {
      windowsHide: true,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        PGCLIENTENCODING: "UTF8",
        PGPASSWORD: process.env.PGPASSWORD,
      },
    },
  );
  const self = { db, output: "", errorCode: "", done: null };
  const finish = (error) => {
    const { done } = self;
    self.done = null;
    done?.(error);
  };
  db.stdout.setEncoding("utf8").on("data", (chunk) => {
    self.output += chunk;
    if (/(^|\n)--finished--\r?\n$/.test(self.output)) finish(null);
  });
  db.stderr.setEncoding("utf8").on("data", (chunk) => {
    self.errorCode ||= chunk.match(/ERROR:\s+([0-9A-Z]{5}):/)?.[1] ?? "";
  });
  db.stdin.on("error", () => db.kill());
  const gone = () => {
    workers.delete(self);
    if (idle.includes(self)) idle.splice(idle.indexOf(self), 1);
    finish(new Error(`Test database query failed (${self.errorCode || "check cluster and marker"})`));
  };
  db.on("error", gone).on("close", gone);
  workers.add(self);
  return self;
}
async function sql(statement, params = {}, role = "service_role") {
  const input = Buffer.from(JSON.stringify(params)).toString("base64");
  const self = idle.pop() ?? worker();
  self.output = "";
  const timer = setTimeout(() => self.db.kill(), 15000);
  try {
    await new Promise((resolve, reject) => {
      self.done = (error) => (error ? reject(error) : resolve());
      self.db.stdin.write(`
    \\set VERBOSITY verbose
    begin;
    select 1 from public.editorial_test_only limit 0;
    ${
      statement
        ? `
      set local role ${role === "postgres" ? "postgres" : "service_role"};
      with args as (select convert_from(decode('${input}', 'base64'), 'UTF8')::jsonb as p)
      ${statement};`
        : `
      insert into auth.users(id) values ('${operatorId}');
      insert into public.operator_principals(account_id, status, capabilities, added_by)
      values ('${operatorId}', 'active', array['account:inspect'], '${operatorId}');
      insert into public.editorial_grants(operator_account_id, property, capabilities)
      values ('${operatorId}', 'singularis', array['read','author','review','approve','publish','media']);`
    }
    commit;
    \\echo --finished--
`);
    });
  } finally {
    clearTimeout(timer);
  }
  if (idle.length < 6) idle.push(self);
  else self.db.stdin.end("\\q\n");
  const output = self.output.replace(/(^|\n)--finished--\r?\n$/, "").trim();
  return output ? JSON.parse(output) : null;
}
function endWorkers() {
  for (const { db } of workers) db.kill();
}

// Setup only. The application never gets write access to members or grants.
const enroll = ({ session, memberId, grants }) =>
  sql(
    `, account as (insert into auth.users(id) select (p->>'account')::uuid from args),
    member as (insert into public.member_profiles(id, account_id, display_name)
      select (p->>'member')::uuid, (p->>'account')::uuid, 'Test creator' from args),
    benefit as (insert into public.entitlement_grants(member_id, resource, action, source, source_id, effective_at)
      select (p->>'member')::uuid, g, 'read', 'administration', 'test', (p->>'at')::timestamptz
      from args, jsonb_array_elements_text(p->'resources') g)
    select 'null'::jsonb`,
    {
      account: session.user.id,
      member: memberId,
      resources: grants.map((g) => g.resource),
      at: session.user.created_at,
    },
    "postgres",
  );
const revokeGrants = (memberId) =>
  sql(
    `, ended as (update public.entitlement_grants set revoked_at = clock_timestamp(), revocation_reason = 'Test'
      where member_id = (select (p->>'member')::uuid from args))
    select 'null'::jsonb`,
    { member: memberId },
    "postgres",
  );

const procedures = new Map([
  [
    "/rest/v1/rpc/editorial_creator_command",
    `select public.editorial_creator_command((p->>'p_actor')::uuid, p->'p_request') from args`,
  ],
  [
    "/rest/v1/rpc/creator_library_command",
    `select public.creator_library_command((p->>'p_actor')::uuid, p->'p_request') from args`,
  ],
  [
    "/rest/v1/rpc/creator_library_review",
    `select public.creator_library_review((p->>'p_actor')::uuid, (p->>'p_session')::uuid, p->'p_request') from args`,
  ],
  [
    "/rest/v1/rpc/creator_library_media",
    `select coalesce(public.creator_library_media(p->>'p_media'), 'null'::jsonb) from args`,
  ],
  [
    "/rest/v1/rpc/create_operator_access_session",
    `select to_jsonb(public.create_operator_access_session(
    (p->>'p_session_id')::uuid, p->>'p_token_digest', (p->>'p_operator_account_id')::uuid,
    p->>'p_auth_session_reference_digest', (p->>'p_reauthenticated_at')::timestamptz,
    (p->>'p_issued_at')::timestamptz, (p->>'p_expires_at')::timestamptz, p->>'p_required_capability'
  )) from args`,
  ],
  [
    "/rest/v1/rpc/editorial_command",
    `select public.editorial_command(
    (p->>'p_actor')::uuid, (p->>'p_session')::uuid, p->'p_request'
  ) from args`,
  ],
  [
    "/rest/v1/rpc/editorial_social",
    `select public.editorial_social(
    (p->>'p_actor')::uuid, (p->>'p_session')::uuid, p->'p_request'
  ) from args`,
  ],
  [
    "/rest/v1/rpc/editorial_social_plan",
    `select public.editorial_social_plan(
    (p->>'p_actor')::uuid, (p->>'p_session')::uuid, p->'p_request'
  ) from args`,
  ],
  [
    "/rest/v1/rpc/editorial_delivery",
    `select public.editorial_delivery(
    p->>'p_destination', p->>'p_slug'
  ) from args`,
  ],
]);

function syntheticSession(role, origin, signingKey) {
  if (!levels.has(role)) throw new Error("Unknown test role");
  const now = Math.floor(Date.now() / 1000);
  const at = new Date(now * 1000).toISOString();
  const user = {
    id: role === "operator" ? operatorId : randomUUID(),
    aud: "authenticated",
    role: "authenticated",
    email: `${role}@example.invalid`,
    email_confirmed_at: at,
    created_at: at,
    last_sign_in_at: at,
    app_metadata: {},
    user_metadata: {},
    factors: [],
  };
  // Even ordinary users have fresh MFA so negative cases reach authorization.
  const claims = {
    iss: origin + "/auth/v1",
    aud: user.aud,
    sub: user.id,
    role: user.role,
    iat: now,
    exp: now + 3600,
    session_id: randomUUID(),
    aal: "aal2",
    amr: [{ method: "totp", timestamp: now }],
  };
  const payload = encode({ typ: "JWT", alg: "HS256" }) + "." + encode(claims);
  const signature = createHmac("sha256", signingKey).update(payload).digest("base64url");
  const session = {
    user,
    access_token: payload + "." + signature,
    refresh_token: secret(),
    token_type: "bearer",
    expires_at: claims.exp,
    expires_in: 3600,
  };
  const memberId = randomUUID();
  const grants = benefits.slice(0, levels.get(role)).map((resource) => ({
    id: randomUUID(),
    member_id: memberId,
    resource,
    action: "read",
    source: "administration",
    source_id: "test",
    created_at: at,
    effective_at: at,
    revoked_at: null,
    expires_at: null,
    revocation_reason: null,
  }));
  return { session, memberId, grants };
}

function matches(filter, value) {
  if (!filter || filter === "eq." + value) return true;
  return filter.startsWith("in.(") && filter.endsWith(")") && filter.slice(4, -1).split(",").includes(value);
}

export async function startProvider() {
  if (process.env.NODE_ENV === "production") throw new Error("Local test only");
  await sql(null);
  const sessions = new Map();
  const signingKey = secret();
  const service = secret();
  const publishable = secret();
  const server = createServer(async (req, res) => {
    const send = (status, data) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(data));
    };
    const deny = () => send(401, { message: "Test session required" });
    if (req.headers.host !== server.address().address + ":" + server.address().port) return deny();
    const { pathname, searchParams } = new URL(req.url, "http://127.0.0.1");
    const header = req.headers.authorization;
    const key = req.headers.apikey;
    const identity = sessions.get(header);
    const eq = (name) => searchParams.get(name)?.match(/^eq\.(.+)$/)?.[1];
    try {
      if (pathname === "/auth/v1/user" && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(req.headers.origin)) {
        res.setHeader("access-control-allow-origin", req.headers.origin);
        res.setHeader("access-control-allow-methods", "GET");
        res.setHeader(
          "access-control-allow-headers",
          "authorization, apikey, x-client-info, x-supabase-api-version, content-type",
        );
        if (req.method === "OPTIONS") return send(204, null);
      }
      if (
        key === publishable &&
        identity &&
        identity.session.expires_at > Date.now() / 1000 &&
        req.method === "GET"
      ) {
        const { session, memberId, grants } = identity;
        if (pathname === "/auth/v1/user") return send(200, session.user);
        if (pathname === "/rest/v1/member_profiles" && eq("account_id") === session.user.id) {
          return send(200, [{ id: memberId }]);
        }
        if (pathname === "/rest/v1/entitlement_grants" && eq("member_id") === memberId) {
          return send(
            200,
            grants.filter((grant) =>
              ["resource", "action", "source"].every((name) => matches(searchParams.get(name), grant[name])),
            ),
          );
        }
      }
      if (key !== service || header !== "Bearer " + service) return deny();
      if (req.method === "GET" && pathname === "/rest/v1/operator_principals") {
        return send(
          200,
          await sql(
            `select coalesce(jsonb_agg(o), '[]')
          from public.operator_principals o, args where o.account_id = (p->>'id')::uuid`,
            { id: eq("account_id") },
          ),
        );
      }
      if (req.method === "GET" && pathname === "/rest/v1/operator_access_sessions") {
        return send(
          200,
          await sql(
            `select coalesce(jsonb_agg(s), '[]')
          from public.operator_access_sessions s, args where s.token_digest = p->>'digest'`,
            { digest: eq("token_digest") },
          ),
        );
      }
      if (req.method === "POST" && procedures.has(pathname)) {
        let body = "";
        for await (const chunk of req.setEncoding("utf8")) {
          body += chunk;
          if (body.length > 512 * 1024) return send(413, {});
        }
        return send(200, await sql(procedures.get(pathname), JSON.parse(body)));
      }
      return send(404, {});
    } catch (error) {
      // Never include request values, session cookies or raw psql logs.
      if (error.message.startsWith("Test database query failed")) console.error(pathname, error.message);
      return send(500, { message: "Test provider request failed" });
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    env: {
      NEXT_PUBLIC_SUPABASE_URL: origin,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishable,
      SUPABASE_SERVICE_ROLE_KEY: service,
      ACCOUNT_ADMINISTRATION_OPERATOR_BFF_ENABLED: "true",
      ACCOUNT_ADMINISTRATION_OPERATOR_SESSION_ISSUANCE_ENABLED: "true",
      MEMBERSHIP_SANDBOX_ENABLED: "false",
    },
    async login(context, baseUrl, role) {
      const url = new URL(baseUrl);
      if (url.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(url.hostname)) {
        throw new Error("Test sessions require loopback");
      }
      const identity = syntheticSession(role, origin, signingKey);
      sessions.set("Bearer " + identity.session.access_token, identity);
      // Creator commands check the database again, so it needs the same member and grants.
      if (levels.get(role) >= 3) await enroll(identity);
      await context.addCookies([
        {
          name: "sb-127-auth-token",
          value: "base64-" + encode(identity.session),
          url: url.origin + "/",
          sameSite: "Lax",
        },
      ]);
      return identity.session.user.id;
    },
    // Leaves the member signed in with no creator grants, as a revocation would.
    async revoke(accountId) {
      for (const identity of sessions.values()) {
        if (identity.session.user.id !== accountId) continue;
        identity.grants = [];
        await revokeGrants(identity.memberId);
      }
    },
    async close() {
      sessions.clear();
      endWorkers();
      server.close();
      server.closeAllConnections();
      await once(server, "close");
    },
  };
}
