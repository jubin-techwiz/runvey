import { z } from 'zod';
import { UserStatus } from './workspaces.ts';

export const InstanceRole = z.enum(['owner', 'admin', 'member']).meta({ id: 'InstanceRole' });
export type InstanceRole = z.infer<typeof InstanceRole>;

export const Username = z
  .string()
  .trim()
  .min(1, 'Enter a username')
  .max(64, 'Use at most 64 characters')
  .regex(/^[A-Za-z0-9._@+-]+$/, 'Use letters, digits and . _ @ + - only');

export const DisplayName = z.string().trim().min(1, 'Enter a display name').max(100);

// Length and strength are checked on the server (passwordProblem), so the message can name the rule.
export const Password = z.string().min(1, 'Enter a password').max(1024);

export const AuthUser = z
  .object({
    id: z.string(),
    username: z.string(),
    displayName: z.string(),
    email: z.string().nullable(),
    instanceRole: InstanceRole,
  })
  .meta({ id: 'AuthUser' });
export type AuthUser = z.infer<typeof AuthUser>;

// setup: no account exists yet; login: signed out; signed-in: the current person.
export const AuthState = z
  .discriminatedUnion('state', [
    z.object({ state: z.literal('setup') }),
    z.object({ state: z.literal('login') }),
    z.object({ state: z.literal('signed-in'), user: AuthUser }),
  ])
  .meta({ id: 'AuthState' });
export type AuthState = z.infer<typeof AuthState>;

export const SetupRequest = z
  .object({
    setupCode: z.string().trim().min(1, 'Enter the setup code').max(64),
    username: Username,
    displayName: DisplayName,
    password: Password,
  })
  .meta({ id: 'SetupRequest' });
export type SetupRequest = z.infer<typeof SetupRequest>;

export const LoginRequest = z
  .object({
    login: z.string().trim().min(1, 'Enter your username or email').max(254),
    password: Password,
  })
  .meta({ id: 'LoginRequest' });
export type LoginRequest = z.infer<typeof LoginRequest>;

export const SignedInResponse = z.object({ user: AuthUser }).meta({ id: 'SignedInResponse' });
export type SignedInResponse = z.infer<typeof SignedInResponse>;

export const ChangePasswordRequest = z
  .object({ current: Password, next: Password })
  .meta({ id: 'ChangePasswordRequest' });
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequest>;

export const SessionInfo = z
  .object({
    id: z.string(),
    createdAt: z.iso.datetime(),
    lastSeenAt: z.iso.datetime(),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    current: z.boolean(),
  })
  .meta({ id: 'SessionInfo' });
export type SessionInfo = z.infer<typeof SessionInfo>;

export const SessionList = z.object({ sessions: z.array(SessionInfo) }).meta({ id: 'SessionList' });
export type SessionList = z.infer<typeof SessionList>;

export const InvitationInfo = z
  .object({
    email: z.string().nullable(),
    workspaceName: z.string().nullable(),
    role: z.string(),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: 'InvitationInfo' });
export type InvitationInfo = z.infer<typeof InvitationInfo>;

export const InvitationPreviewRequest = z
  .object({ token: z.string().min(1).max(128) })
  .meta({ id: 'InvitationPreviewRequest' });
export type InvitationPreviewRequest = z.infer<typeof InvitationPreviewRequest>;

export const UserSummary = z
  .object({
    id: z.string(),
    username: z.string(),
    displayName: z.string(),
    email: z.string().nullable(),
    instanceRole: InstanceRole,
    status: UserStatus,
    lastLoginAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'UserSummary' });
export type UserSummary = z.infer<typeof UserSummary>;

export const UserList = z.object({ users: z.array(UserSummary) }).meta({ id: 'UserList' });
export type UserList = z.infer<typeof UserList>;

export const AcceptInvitationRequest = z
  .object({
    token: z.string().min(1).max(128),
    username: Username,
    displayName: DisplayName,
    password: Password,
  })
  .meta({ id: 'AcceptInvitationRequest' });
export type AcceptInvitationRequest = z.infer<typeof AcceptInvitationRequest>;

export const OkResponse = z.object({ ok: z.literal(true) }).meta({ id: 'OkResponse' });
export type OkResponse = z.infer<typeof OkResponse>;
