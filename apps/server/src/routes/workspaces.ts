import {
  AddMemberRequest,
  CreateInvitationRequest,
  CreateWorkspaceRequest,
  InstanceRole,
  type OkResponse,
  SetMemberRoleRequest,
  UpdateWorkspaceRequest,
  type UserList,
  UserStatus,
} from '@runvey/contracts';
import { type Request, type Response, Router } from 'express';
import type { AuditSink } from '../auth/audit.ts';
import { requireSignedIn } from '../auth/middleware.ts';
import { workspaceAccess } from '../auth/permissions.ts';
import type { Env } from '../config/env.ts';
import type { Db } from '../db/client.ts';
import { parseBody } from '../middleware/validate.ts';
import { UserRepository } from '../repositories/user-repository.ts';
import { type Actor, WorkspaceService } from '../services/workspace-service.ts';
import { trimTrailingSlashes } from '../util/text.ts';

const ok: OkResponse = { ok: true };

function actorOf(req: Request, res: Response): Actor {
  const actor: Actor = { user: requireSignedIn(res).user, access: workspaceAccess(res) };
  if (req.ip) actor.ip = req.ip;
  return actor;
}

const param = (req: Request, name: string): string => {
  const value: unknown = req.params[name];
  return typeof value === 'string' ? value : '';
};

// Where links that Runvey hands out point: RUNVEY_PUBLIC_URL, else the address this request used.
const baseUrlOf = (env: Env, req: Request) =>
  trimTrailingSlashes(
    env.RUNVEY_PUBLIC_URL ?? `${req.protocol}://${req.get('host') ?? 'localhost'}`,
  );

// Workspaces, members and invitations. Levels are in auth/permissions.ts; `authorize` has already
// resolved the workspace from the :id in the path and checked the caller's role there.
export function workspacesRouter(deps: { db: Db; env: Env; audit: AuditSink }): Router {
  const service = new WorkspaceService(deps.db, deps.audit);
  const users = new UserRepository(deps.db);
  const router = Router();

  router.get('/workspaces', async (_req, res) => {
    res.json(await service.listMine(requireSignedIn(res).user.id));
  });

  router.post('/workspaces', async (req, res) => {
    const input = parseBody(CreateWorkspaceRequest, req.body);
    res.status(201).json(await service.create(input, requireSignedIn(res).user, req.ip));
  });

  router.patch('/workspaces/:id', async (req, res) => {
    const input = parseBody(UpdateWorkspaceRequest, req.body);
    res.json(await service.update(input, actorOf(req, res)));
  });

  router.post('/workspaces/:id/archive', async (req, res) => {
    res.json(await service.archive(actorOf(req, res)));
  });

  router.post('/workspaces/:id/restore', async (req, res) => {
    res.json(await service.restore(actorOf(req, res)));
  });

  router.get('/workspaces/:id/members', async (_req, res) => {
    res.json(await service.listMembers(workspaceAccess(res).workspace.id));
  });

  router.get('/workspaces/:id/member-candidates', async (req, res) => {
    res.json(await service.candidates(actorOf(req, res)));
  });

  router.post('/workspaces/:id/members', async (req, res) => {
    const input = parseBody(AddMemberRequest, req.body);
    await service.addMember(input, actorOf(req, res));
    res.status(201).json(await service.listMembers(workspaceAccess(res).workspace.id));
  });

  router.patch('/workspaces/:id/members/:userId', async (req, res) => {
    const { role } = parseBody(SetMemberRoleRequest, req.body);
    await service.setRole(param(req, 'userId'), role, actorOf(req, res));
    res.json(await service.listMembers(workspaceAccess(res).workspace.id));
  });

  router.delete('/workspaces/:id/members/:userId', async (req, res) => {
    await service.removeMember(param(req, 'userId'), actorOf(req, res));
    res.json(ok);
  });

  router.post('/workspaces/:id/invitations', async (req, res) => {
    const input = parseBody(CreateInvitationRequest, req.body);
    res
      .status(201)
      .json(await service.createInvitation(input, actorOf(req, res), baseUrlOf(deps.env, req)));
  });

  router.get('/users', async (_req, res) => {
    const body: UserList = {
      users: (await users.list()).map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        email: u.email,
        instanceRole: InstanceRole.parse(u.instanceRole),
        status: UserStatus.parse(u.status),
        lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
        createdAt: u.createdAt.toISOString(),
      })),
    };
    res.json(body);
  });

  return router;
}
