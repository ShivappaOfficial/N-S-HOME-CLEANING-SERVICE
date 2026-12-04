const CORS_HEADERS = {
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
};
const FOLDER = "ns-home-cleaning";

function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return "*";
  const allowed = (env.ALLOWED_ORIGINS || "")
    .split(",").map(v => v.trim()).filter(Boolean);
  return allowed.includes(origin) ? origin : null;
}
function response(request, env, body, status = 200, extra = {}) {
  const origin = allowedOrigin(request, env);
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extra,
  });
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
    Object.entries(CORS_HEADERS).forEach(([k, v]) => headers.set(k, v));
  }
  return new Response(JSON.stringify(body), { status, headers });
}
const enc = new TextEncoder();
function b64url(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromB64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")), c => c.charCodeAt(0));
}
async function hmac(value, secret) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(value)));
}
async function sha1Hex(value) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", enc.encode(value)));
  return [...digest].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function safeEqual(a, b) {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(String(a))),
    crypto.subtle.digest("SHA-256", enc.encode(String(b))),
  ]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let diff = 0; for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
async function issueToken(env) {
  const payload = b64url(enc.encode(JSON.stringify({ sub: "admin", exp: Math.floor(Date.now() / 1000) + 8 * 60 * 60 })));
  return payload + "." + b64url(await hmac(payload, env.SESSION_SECRET));
}
async function isAdmin(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const parts = token.split(".");
  if (parts.length !== 2 || !env.SESSION_SECRET) return false;
  try {
    const expected = await hmac(parts[0], env.SESSION_SECRET);
    const actual = fromB64url(parts[1]);
    if (expected.length !== actual.length) return false;
    let diff = 0; for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ actual[i];
    if (diff) return false;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(parts[0])));
    return payload.sub === "admin" && payload.exp > Math.floor(Date.now() / 1000);
  } catch { return false; }
}
async function cloudinarySignature(params, secret) {
  const canonical = Object.keys(params).sort().map(k => `${k}=${params[k]}`).join("&");
  return sha1Hex(canonical + secret);
}
async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}
function validTitle(value) { return typeof value === "string" && value.trim().length > 0 && value.trim().length <= 100; }

export default {
  async fetch(request, env) {
    const origin = allowedOrigin(request, env);
    if (request.headers.has("Origin") && !origin) return new Response("Origin not allowed", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
      ...CORS_HEADERS,
      ...(origin ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin" } : {}),
    }});

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (path === "/api/health" && request.method === "GET") {
        return response(request, env, { ok: true, service: "NS Home Cleaning API" });
      }

      if (path === "/api/login" && request.method === "POST") {
        const body = await readJson(request);
        if (!body || typeof body.username !== "string" || typeof body.password !== "string")
          return response(request, env, { error: "Username and password are required." }, 400);
        if (!env.ADMIN_USERNAME || !env.ADMIN_PASSWORD || !env.SESSION_SECRET)
          return response(request, env, { error: "Admin secrets are not configured." }, 500);
        const [userOk, passOk] = await Promise.all([
          safeEqual(body.username.trim(), env.ADMIN_USERNAME),
          safeEqual(body.password, env.ADMIN_PASSWORD),
        ]);
        if (!userOk || !passOk) return response(request, env, { error: "Invalid username or password." }, 401);
        return response(request, env, { token: await issueToken(env), expiresIn: 28800 });
      }

      if (path === "/api/gallery" && request.method === "GET") {
        const result = await env.DB.prepare(
          "SELECT id, title, description, media_type, media_url, created_at FROM gallery ORDER BY created_at DESC LIMIT 200"
        ).all();
        return response(request, env, { items: result.results || [] });
      }

      if (path === "/api/upload-signature" && request.method === "POST") {
        if (!(await isAdmin(request, env))) return response(request, env, { error: "Please log in again." }, 401);
        const body = await readJson(request);
        if (!body || !["image", "video"].includes(body.mediaType))
          return response(request, env, { error: "Only image and video uploads are supported." }, 400);
        if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET)
          return response(request, env, { error: "Cloudinary secrets are not configured." }, 500);
        const timestamp = Math.floor(Date.now() / 1000);
        const params = { folder: FOLDER, timestamp: String(timestamp) };
        return response(request, env, {
          cloudName: env.CLOUDINARY_CLOUD_NAME,
          apiKey: env.CLOUDINARY_API_KEY,
          timestamp,
          folder: FOLDER,
          signature: await cloudinarySignature(params, env.CLOUDINARY_API_SECRET),
        });
      }

      if (path === "/api/gallery" && request.method === "POST") {
        if (!(await isAdmin(request, env))) return response(request, env, { error: "Please log in again." }, 401);
        const body = await readJson(request);
        if (!body || !validTitle(body.title) || !["image", "video"].includes(body.media_type) ||
            typeof body.media_url !== "string" || typeof body.public_id !== "string")
          return response(request, env, { error: "Valid title and uploaded media details are required." }, 400);
        let mediaUrl;
        try { mediaUrl = new URL(body.media_url); } catch { return response(request, env, { error: "Invalid media URL." }, 400); }
        if (mediaUrl.protocol !== "https:" || mediaUrl.hostname !== "res.cloudinary.com" ||
            !mediaUrl.pathname.startsWith(`/${env.CLOUDINARY_CLOUD_NAME}/`))
          return response(request, env, { error: "Media must come from this Cloudinary account." }, 400);
        if (!/^[A-Za-z0-9_./-]{1,240}$/.test(body.public_id))
          return response(request, env, { error: "Invalid Cloudinary public ID." }, 400);
        const id = crypto.randomUUID();
        const title = body.title.trim();
        const description = typeof body.description === "string" ? body.description.trim().slice(0, 500) : "";
        await env.DB.prepare(
          "INSERT INTO gallery (id, title, description, media_type, media_url, public_id) VALUES (?, ?, ?, ?, ?, ?)"
        ).bind(id, title, description, body.media_type, mediaUrl.href, body.public_id).run();
        return response(request, env, { ok: true, id });
      }

      const deleteMatch = path.match(/^\/api\/gallery\/([0-9a-f-]{36})$/i);
      if (deleteMatch && request.method === "DELETE") {
        if (!(await isAdmin(request, env))) return response(request, env, { error: "Please log in again." }, 401);
        const id = deleteMatch[1];
        const item = await env.DB.prepare("SELECT id, media_type, public_id FROM gallery WHERE id = ?").bind(id).first();
        if (!item) return response(request, env, { error: "Gallery item not found." }, 404);
        const timestamp = Math.floor(Date.now() / 1000);
        const params = { public_id: item.public_id, timestamp: String(timestamp) };
        const signature = await cloudinarySignature(params, env.CLOUDINARY_API_SECRET);
        const form = new FormData();
        form.set("public_id", item.public_id);
        form.set("timestamp", String(timestamp));
        form.set("api_key", env.CLOUDINARY_API_KEY);
        form.set("signature", signature);
        const resourceType = item.media_type === "video" ? "video" : "image";
        const destroyResponse = await fetch(`https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/${resourceType}/destroy`, { method: "POST", body: form });
        const destroyResult = await destroyResponse.json().catch(() => ({}));
        if (!destroyResponse.ok || (destroyResult.result && !["ok", "not found"].includes(destroyResult.result)))
          return response(request, env, { error: "Cloudinary could not delete this file. The gallery record was kept." }, 502);
        await env.DB.prepare("DELETE FROM gallery WHERE id = ?").bind(id).run();
        return response(request, env, { ok: true });
      }

      return response(request, env, { error: "Not found." }, 404);
    } catch (error) {
      console.error("API error", error);
      return response(request, env, { error: "An unexpected server error occurred." }, 500);
    }
  },
};
