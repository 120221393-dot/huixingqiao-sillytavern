const UPSTREAM = 'https://generativelanguage.googleapis.com';

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, x-goog-api-key, Accept',
    'Access-Control-Max-Age': '86400',
};

export default {
    async fetch(request) {
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: CORS });
        }
        const url = new URL(request.url);
        const target = UPSTREAM + url.pathname + url.search;
        const headers = new Headers(request.headers);
        headers.delete('host');
        headers.delete('origin');
        headers.delete('referer');
        const upstream = await fetch(target, {
            method: request.method,
            headers,
            body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
            redirect: 'manual',
        });
        const out = new Headers(upstream.headers);
        out.delete('content-encoding');
        out.delete('content-length');
        for (const key of Object.keys(CORS)) out.set(key, CORS[key]);
        return new Response(upstream.body, { status: upstream.status, headers: out });
    },
};
