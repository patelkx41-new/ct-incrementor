
// src/lib/ct.ts
import {
    ClientBuilder,
    type AuthMiddlewareOptions,
    type HttpMiddlewareOptions
} from '@commercetools/sdk-client-v2';
import { createApiBuilderFromCtpClient } from '@commercetools/platform-sdk';

const {
    CTP_PROJECT_KEY,
    CTP_CLIENT_ID,
    CTP_CLIENT_SECRET,
    CTP_AUTH_URL,
    CTP_API_URL
} = process.env;

// helpful check
const missing = [
    ['CTP_PROJECT_KEY', CTP_PROJECT_KEY],
    ['CTP_CLIENT_ID', CTP_CLIENT_ID],
    ['CTP_CLIENT_SECRET', CTP_CLIENT_SECRET],
    ['CTP_AUTH_URL', CTP_AUTH_URL],
    ['CTP_API_URL', CTP_API_URL]
].filter(([_, v]) => !v).map(([n]) => n);

if (missing.length) {
    throw new Error(`Missing CT env vars: ${missing.join(', ')}`);
}

//  IMPORTANT: host is the single base URL; oauthUri is just the path
const authOptions: AuthMiddlewareOptions = {
    host: CTP_AUTH_URL!,
    projectKey: CTP_PROJECT_KEY!,
    credentials: {
        clientId: CTP_CLIENT_ID!,
        clientSecret: CTP_CLIENT_SECRET!
    },
    oauthUri: '/oauth/token',    // do NOT pass full URL here
    scopes: [`manage_project:${CTP_PROJECT_KEY}`]
};

const httpOptions: HttpMiddlewareOptions = {
    host: CTP_API_URL!,
    fetch: globalThis.fetch
};

const client = new ClientBuilder()
    .withClientCredentialsFlow(authOptions)
    .withHttpMiddleware(httpOptions)
    .withUserAgentMiddleware({ name: 'ct-connect-cart-sequencer', version: '1.0.0' })
    .build();

export const apiRoot = createApiBuilderFromCtpClient(client)
    .withProjectKey({ projectKey: CTP_PROJECT_KEY! });
