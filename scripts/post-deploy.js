
// scripts/post-deploy.js
// ESM compatible (package.json "type":"module")
import {
    ClientBuilder
} from '@commercetools/sdk-client-v2';
import { createApiBuilderFromCtpClient } from '@commercetools/platform-sdk';

// ---- Read env (Connect injects these) ----
const {
    CTP_PROJECT_KEY,
    CTP_CLIENT_ID,
    CTP_CLIENT_SECRET,
    CTP_AUTH_URL,
    CTP_API_URL,
    CTP_SCOPE,
    CONNECT_SERVICE_URL,            // <-- Connect gives public service URL at postDeploy
    EXTENSION_SHARED_SECRET
} = process.env;

// ---- Basic validation ----
const missing = [
    ['CTP_PROJECT_KEY', CTP_PROJECT_KEY],
    ['CTP_CLIENT_ID', CTP_CLIENT_ID],
    ['CTP_CLIENT_SECRET', CTP_CLIENT_SECRET],
    ['CTP_AUTH_URL', CTP_AUTH_URL],
    ['CTP_API_URL', CTP_API_URL],
    ['CTP_SCOPE', CTP_SCOPE],
    ['CONNECT_SERVICE_URL', CONNECT_SERVICE_URL],
    ['EXTENSION_SHARED_SECRET', EXTENSION_SHARED_SECRET],
].filter(([_, v]) => !v).map(([n]) => n);

if (missing.length) {
    console.error(`Post-deploy missing env: ${missing.join(', ')}`);
    process.exit(1);
}

// ---- Build commercetools client ----
const client = new ClientBuilder()
    .withClientCredentialsFlow({
        host: CTP_AUTH_URL,
        projectKey: CTP_PROJECT_KEY,
        credentials: { clientId: CTP_CLIENT_ID, clientSecret: CTP_CLIENT_SECRET },
        oauthUri: '/oauth/token',
        scopes: CTP_SCOPE.split(/\s+/).filter(Boolean),
    })
    .withHttpMiddleware({
        host: CTP_API_URL,                  // e.g. https://api.europe-west1.gcp.commercetools.com
        fetch: globalThis.fetch
    })
    .withUserAgentMiddleware({ name: 'ct-connect-post-deploy', version: '1.0.0' })
    .build();

const apiRoot = createApiBuilderFromCtpClient(client)
    .withProjectKey({ projectKey: CTP_PROJECT_KEY });

// ---- Desired Extension config ----
const EXTENSION_KEY = 'cart-sequencer';
const EXTENSION_URL = `${CONNECT_SERVICE_URL}/extension`; // points to your Express endpoint
const TIMEOUT_MS = 2000; // default non-payment timeout (keep it small & fast)

const desiredDestination = {
    type: 'HTTP',
    url: EXTENSION_URL,
    authentication: {
        type: 'AuthorizationHeader',
        headerValue: `Bearer ${EXTENSION_SHARED_SECRET}`
    }
};

const desiredTriggers = [
    { resourceTypeId: 'cart', actions: ['Create'] },
    { resourceTypeId: 'cart', actions: ['Update'] }
];

// ---- Helper: compare minimal fields ----
function sameDestination(a, b) {
    if (!a || !b) return false;
    const authA = a.authentication || {};
    const authB = b.authentication || {};
    return a.type === b.type
        && a.url === b.url
        && authA.type === authB.type
        && authA.headerValue === authB.headerValue;
}
function sameTriggers(a = [], b = []) {
    const norm = t => `${t.resourceTypeId}:${(t.actions || []).sort().join(',')}`;
    const sa = a.map(norm).sort().join('|');
    const sb = b.map(norm).sort().join('|');
    return sa === sb;
}

(async () => {
    try {
        // Try to fetch existing Extension by key
        let existing;
        try {
            const { body } = await apiRoot.extensions().withKey({ key: EXTENSION_KEY }).get().execute();
            existing = body;
            console.log(JSON.stringify({ msg: 'Extension found', key: EXTENSION_KEY, version: body.version }));
        } catch (e) {
            // 404 -> not found
            existing = null;
        }

        if (!existing) {
            // ---- Create Extension ----
            const draft = {
                key: EXTENSION_KEY,
                destination: desiredDestination,
                triggers: desiredTriggers,
                timeoutInMs: TIMEOUT_MS
            };
            const { body } = await apiRoot.extensions().post({ body: draft }).execute();
            console.log(JSON.stringify({ msg: 'Extension created', id: body.id, version: body.version }));
        } else {
            // ---- Update if config differs ----
            const actions = [];
            if (!sameDestination(existing.destination, desiredDestination)) {
                actions.push({ action: 'changeDestination', destination: desiredDestination });
            }
            if (!sameTriggers(existing.triggers, desiredTriggers)) {
                actions.push({ action: 'changeTriggers', triggers: desiredTriggers });
            }
            if (existing.timeoutInMs !== TIMEOUT_MS) {
                actions.push({ action: 'setTimeoutInMs', timeoutInMs: TIMEOUT_MS });
            }

            if (actions.length > 0) {
                const { body } = await apiRoot
                    .extensions()
                    .withKey({ key: EXTENSION_KEY })
                    .post({ body: { version: existing.version, actions } })
                    .execute();
                console.log(JSON.stringify({ msg: 'Extension updated', version: body.version, actions: actions.map(a => a.action) }));
            } else {
                console.log(JSON.stringify({ msg: 'Extension already up-to-date', key: EXTENSION_KEY }));
            }
        }

        // Reminder: extension changes can take up to ~1 minute to become active (eventual consistency).
        console.log(JSON.stringify({ msg: 'Post-deploy completed. Note: Extension changes may take up to ~1 minute to take effect.' }));
    } catch (err) {
        console.error('Post-deploy failed:', err?.body?.message || err.message);
        process.exit(1);
    }
})();
