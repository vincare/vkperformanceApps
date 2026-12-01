import { timingSafeEqual } from "node:crypto";

const MAX_COMPRESSED = 1050000;
const MAX_JSON = 5 * 1024 * 1024;
const MAX_TEXT = 768 * 1024;
const encoder = new TextEncoder();

async function readBytes(stream: ReadableStream<Uint8Array>, limit: number) {
    const reader = stream.getReader();
    const parts: Uint8Array[] = [];
    let length = 0;
    for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > limit) {
            await reader.cancel();
            throw new RangeError("Payload too large");
        }
        parts.push(value);
    }
    const result = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
        result.set(part, offset);
        offset += part.length;
    }
    return result;
}

async function digest(bytes: Uint8Array<ArrayBuffer>) {
    return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

Deno.serve(async (req) => {
    if (req.method !== "POST") return new Response(null, { status: 405 });
    const expectedCode = Deno.env.get("MVIEWS_LOG_UPLOAD_CODE");
    const apiKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const endpoint = Deno.env.get("SUPABASE_URL");
    if (!expectedCode || !apiKey || !endpoint) return new Response(null, { status: 503 });

    const code = req.headers.get("X-MViews-Upload-Code") || "";
    if (!/^\d{4}$/.test(code) ||
        !timingSafeEqual(await digest(encoder.encode(code)), await digest(encoder.encode(expectedCode)))) {
        return new Response(null, { status: 401 });
    }

    let id: string;
    let payload: { version: string; entry_count: number; log_text: string };
    try {
        if (!req.body) return new Response(null, { status: 400 });
        const { body } = JSON.parse(new TextDecoder().decode(await readBytes(req.body, MAX_COMPRESSED)));
        if (typeof body !== "string") return new Response(null, { status: 400 });
        const compressed = Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
        const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
        const decoded = await readBytes(stream, MAX_JSON);
        payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decoded));
        if (!payload || typeof payload.version !== "string" || !/^\d+\.\d+\.\d+([+-][A-Za-z0-9.-]+)?$/.test(payload.version) ||
            payload.version.length > 64 || !Number.isSafeInteger(payload.entry_count) || payload.entry_count < 1 ||
            typeof payload.log_text !== "string" || !payload.log_text || encoder.encode(payload.log_text).length > MAX_TEXT ||
            payload.log_text.includes("\u0000")) return new Response(null, { status: 400 });
        const canonical = JSON.stringify({ version: payload.version, entry_count: payload.entry_count, log_text: payload.log_text });
        id = Array.from(await digest(encoder.encode(canonical)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    } catch (error) {
        return new Response(null, { status: error instanceof RangeError ? 413 : 400 });
    }

    try {
        const response = await fetch(endpoint + "/rest/v1/MView_AppLogs?on_conflict=snapshot_id", {
            method: "POST",
            headers: {
                apikey: apiKey, Authorization: "Bearer " + apiKey,
                "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=minimal",
            },
            body: JSON.stringify({ snapshot_id: id, app_version: payload.version, entry_count: payload.entry_count, log_text: payload.log_text }),
        });
        if (response.body) await response.body.cancel();
        return new Response(null, { status: response.ok ? 200 : 502 });
    } catch {
        return new Response(null, { status: 502 });
    }
});
