import { z } from 'zod';
import {
  AcceptInvitationRequest,
  AuthState,
  ChangePasswordRequest,
  InvitationInfo,
  InvitationPreviewRequest,
  LoginRequest,
  OkResponse,
  SessionList,
  SetupRequest,
  SignedInResponse,
  UserList,
} from './auth.ts';
import { ErrorEnvelope } from './errors.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';

const tags = ['Accounts'];
const signedInCookie = 'Signed in. Sets the runvey_sid session cookie.';

export const authPaths: Paths = {
  '/api/auth/state': {
    get: {
      tags,
      summary: 'Whether Runvey needs setup, and who is signed in',
      responses: { '200': json(AuthState, 'Current state'), default: errorResponse },
    },
  },
  '/api/auth/setup': {
    post: {
      tags,
      summary: 'Create the owner account (first run only, with the setup code from the server log)',
      requestBody: jsonBody(SetupRequest),
      responses: {
        '201': json(SignedInResponse, signedInCookie),
        '403': json(ErrorEnvelope, 'Wrong setup code'),
        '409': json(ErrorEnvelope, 'Already set up'),
        default: errorResponse,
      },
    },
  },
  '/api/auth/login': {
    post: {
      tags,
      summary: 'Sign in with a username or email and password',
      requestBody: jsonBody(LoginRequest),
      responses: {
        '200': json(SignedInResponse, signedInCookie),
        '401': json(ErrorEnvelope, 'Wrong username or password'),
        '429': json(ErrorEnvelope, 'Too many attempts'),
        default: errorResponse,
      },
    },
  },
  '/api/auth/logout': {
    post: {
      tags,
      summary: 'Sign out this browser',
      responses: { '200': json(OkResponse, 'Signed out'), default: errorResponse },
    },
  },
  '/api/auth/password': {
    post: {
      tags,
      summary: 'Change your password; signs out your other sessions',
      requestBody: jsonBody(ChangePasswordRequest),
      responses: { '200': json(OkResponse, 'Password changed'), default: errorResponse },
    },
  },
  '/api/auth/sessions': {
    get: {
      tags,
      summary: 'Your signed-in sessions',
      responses: {
        '200': json(SessionList, 'Sessions, most recent first'),
        default: errorResponse,
      },
    },
  },
  '/api/auth/sessions/{id}': {
    delete: {
      tags,
      summary: 'Sign out one of your sessions',
      requestParams: { path: z.object({ id: z.string() }) },
      responses: { '200': json(OkResponse, 'Session ended'), default: errorResponse },
    },
  },
  '/api/invitations/preview': {
    post: {
      tags,
      summary: 'What an invitation link is for (POST keeps the token out of URLs)',
      requestBody: jsonBody(InvitationPreviewRequest),
      responses: {
        '200': json(InvitationInfo, 'A usable invitation'),
        '404': json(ErrorEnvelope, 'Not a valid link'),
        '410': json(ErrorEnvelope, 'Used or expired'),
        default: errorResponse,
      },
    },
  },
  '/api/invitations/accept': {
    post: {
      tags,
      summary: 'Create an account from an invitation link',
      requestBody: jsonBody(AcceptInvitationRequest),
      responses: {
        '201': json(SignedInResponse, signedInCookie),
        '409': json(ErrorEnvelope, 'Username taken'),
        '410': json(ErrorEnvelope, 'Used or expired'),
        default: errorResponse,
      },
    },
  },
  '/api/users': {
    get: {
      tags: ['Administration'],
      summary: 'Every account on this Runvey (instance admins)',
      responses: { '200': json(UserList, 'Accounts, oldest first'), default: errorResponse },
    },
  },
};
