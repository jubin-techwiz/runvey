import { PERSONAL_WORKSPACE, SIGNED_IN_USER } from './fake-api.ts';

// Shared test data beyond the defaults in fake-api.ts.

export const TEAM_WORKSPACE = {
  ...PERSONAL_WORKSPACE,
  id: 'w-team',
  name: 'QA team',
  kind: 'team',
  memberCount: 2,
} as const;

export const OWNER_MEMBER = {
  userId: SIGNED_IN_USER.id,
  username: SIGNED_IN_USER.username,
  displayName: SIGNED_IN_USER.displayName,
  email: null,
  role: 'owner',
  status: 'active',
  addedAt: '2026-12-27T00:00:00.000Z',
} as const;

export const EDITOR_MEMBER = {
  userId: 'u2',
  username: 'pat',
  displayName: 'Pat Lee',
  email: 'pat@example.com',
  role: 'editor',
  status: 'active',
  addedAt: '2026-12-27T00:00:00.000Z',
} as const;

// Makes the team workspace the one the app opens in.
export function preferTeamWorkspace(): void {
  localStorage.setItem('runvey.workspace', TEAM_WORKSPACE.id);
}

export const STAGING = {
  id: 'e1',
  name: 'Staging',
  baseUrl: 'https://staging.example.com',
  variables: [
    { name: 'region', value: 'eu-west', secret: false },
    { name: 'apiToken', value: '***', secret: true },
  ],
  defaultHeaders: { Accept: 'application/json' },
  requestTimeoutMs: null,
  allowInsecureTls: false,
  trustedHosts: [],
  protected: false,
  apis: [],
  webApps: [],
  createdAt: '2026-12-27T00:00:00.000Z',
  updatedAt: '2026-12-27T00:00:00.000Z',
} as const;

// A protected environment not named "Production", so the badge is the only "Production" text.
export const LIVE = {
  ...STAGING,
  id: 'e2',
  name: 'Live',
  baseUrl: 'https://api.example.com',
  variables: [],
  defaultHeaders: {},
  protected: true,
} as const;

export const ORDERS_SOURCE = {
  id: 's1',
  name: 'Orders service',
  type: 'openapi',
  origin: 'url',
  location: 'https://orders.example.com/openapi.json',
  specVersion: 'OpenAPI 3.1',
  apiCount: 3,
  detectedBaseUrl: 'https://orders.example.com',
  detectedAuth: [],
  variables: [],
  defaultHeaders: {},
  importedAt: '2026-12-27T09:12:00.000Z',
} as const;

export const PASTED_SOURCE = {
  ...ORDERS_SOURCE,
  id: 's2',
  name: 'Users (legacy)',
  origin: 'paste',
  location: null,
  specVersion: 'Swagger 2.0',
  apiCount: 0,
} as const;

const summary = (
  id: string,
  method: string,
  path: string,
  tag: string,
  text: string,
  edited = false,
) => ({ id, sourceId: 's1', tag, method, path, operationId: null, summary: text, edited });

export const ORDER_ENDPOINTS = [
  summary('a1', 'GET', '/orders', 'orders', 'List orders'),
  summary('a2', 'POST', '/orders', 'orders', 'Create an order'),
  summary('a3', 'GET', '/customers/{customerId}', 'customers', 'Get a customer', true),
] as const;

export const GET_ORDERS = {
  ...ORDER_ENDPOINTS[0],
  operationId: 'listOrders',
  tags: ['orders'],
  description: 'Returns the orders, newest first.',
  parameters: [
    {
      name: 'status',
      in: 'query',
      required: false,
      description: null,
      schema: { type: 'string' },
      example: null,
    },
  ],
  requestBody: null,
  responses: [
    {
      status: '200',
      description: 'The orders',
      contentType: 'application/json',
      schema: null,
      example: null,
    },
  ],
  updatedAt: '2026-12-27T09:12:00.000Z',
} as const;
