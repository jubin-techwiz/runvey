import { z } from 'zod';
import { OkResponse } from './auth.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';
import {
  AddMemberRequest,
  CreateInvitationRequest,
  CreateWorkspaceRequest,
  InvitationLink,
  MemberCandidateList,
  MemberList,
  SetMemberRoleRequest,
  UpdateWorkspaceRequest,
  Workspace,
  WorkspaceList,
} from './workspaces.ts';

const tags = ['Workspaces'];
const id = z.object({ id: z.string() });
const member = z.object({ id: z.string(), userId: z.string() });

export const workspacesPaths: Paths = {
  '/api/workspaces': {
    get: {
      tags,
      summary: 'Your workspaces: personal first, then teams by name',
      responses: {
        '200': json(WorkspaceList, 'Workspaces and your role in each'),
        default: errorResponse,
      },
    },
    post: {
      tags,
      summary: 'Create a team workspace (instance admins); you become its owner',
      requestBody: jsonBody(CreateWorkspaceRequest),
      responses: { '201': json(Workspace, 'Created'), default: errorResponse },
    },
  },
  '/api/workspaces/{id}': {
    patch: {
      tags,
      summary: 'Rename a workspace or change its description',
      requestParams: { path: id },
      requestBody: jsonBody(UpdateWorkspaceRequest),
      responses: { '200': json(Workspace, 'Updated'), default: errorResponse },
    },
  },
  '/api/workspaces/{id}/archive': {
    post: {
      tags,
      summary: 'Archive a team workspace: it stays readable and refuses changes',
      requestParams: { path: id },
      responses: { '200': json(Workspace, 'Archived'), default: errorResponse },
    },
  },
  '/api/workspaces/{id}/restore': {
    post: {
      tags,
      summary: 'Restore an archived workspace',
      requestParams: { path: id },
      responses: { '200': json(Workspace, 'Restored'), default: errorResponse },
    },
  },
  '/api/workspaces/{id}/members': {
    get: {
      tags,
      summary: 'Members and their roles',
      requestParams: { path: id },
      responses: { '200': json(MemberList, 'Members, owners first'), default: errorResponse },
    },
    post: {
      tags,
      summary: 'Add an existing account',
      requestParams: { path: id },
      requestBody: jsonBody(AddMemberRequest),
      responses: { '201': json(MemberList, 'Members after the change'), default: errorResponse },
    },
  },
  '/api/workspaces/{id}/member-candidates': {
    get: {
      tags,
      summary: 'Active accounts that are not members yet',
      requestParams: { path: id },
      responses: { '200': json(MemberCandidateList, 'Candidates'), default: errorResponse },
    },
  },
  '/api/workspaces/{id}/members/{userId}': {
    patch: {
      tags,
      summary: "Change a member's role",
      requestParams: { path: member },
      requestBody: jsonBody(SetMemberRoleRequest),
      responses: { '200': json(MemberList, 'Members after the change'), default: errorResponse },
    },
    delete: {
      tags,
      summary: 'Remove a member; their access ends on their next request',
      requestParams: { path: member },
      responses: { '200': json(OkResponse, 'Removed'), default: errorResponse },
    },
  },
  '/api/workspaces/{id}/invitations': {
    post: {
      tags,
      summary:
        'Create a single-use link that makes an account and joins this workspace (instance admins)',
      requestParams: { path: id },
      requestBody: jsonBody(CreateInvitationRequest),
      responses: { '201': json(InvitationLink, 'The link, shown once'), default: errorResponse },
    },
  },
};
