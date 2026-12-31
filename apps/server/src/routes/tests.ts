import {
  BulkDeleteTestsRequest,
  CreateSuiteRequest,
  CreateTestCaseRequest,
  CreateTestsFromApisRequest,
  CreateWorkflowRequest,
  RestoreWorkflowVersionRequest,
  TestListQuery,
  UpdateSuiteRequest,
  UpdateTestCaseRequest,
  UpdateWorkflowRequest,
} from '@runvey/contracts';
import { type Request, type Response, Router } from 'express';
import { requireSignedIn } from '../auth/middleware.ts';
import type { Db } from '../db/client.ts';
import { notFound } from '../errors.ts';
import { parseBody } from '../middleware/validate.ts';
import type { Keyring } from '../security/encryption.ts';
import type { Actor, TestLibraryService } from '../services/test-library-service.ts';

const idOf = (req: Request) => (typeof req.params.id === 'string' ? req.params.id : '');
const userOf = (res: Response) => requireSignedIn(res).user.id;
const actorOf = (res: Response): Actor => {
  const { user } = requireSignedIn(res);
  return { id: user.id, name: user.displayName };
};
// A version number in the path; anything else is a version that doesn't exist.
const versionOf = (req: Request) => {
  const n = Number(req.params.version);
  if (!Number.isInteger(n) || n < 1) throw notFound('Version not found');
  return n;
};

// Test cases, workflows and suites of the request's workspace, and the Tests list.
export function testsRouter(deps: {
  db: Db;
  keyring: Keyring;
  library: TestLibraryService;
}): Router {
  const s = deps.library;
  const router = Router();

  router.get('/tests', async (req, res) => {
    res.json(await s.list(parseBody(TestListQuery, req.query)));
  });
  router.post('/tests/from-apis', async (req, res) => {
    const { apiIds } = parseBody(CreateTestsFromApisRequest, req.body);
    res.status(201).json(await s.fromApis(apiIds, userOf(res)));
  });
  router.post('/tests/bulk-delete', async (req, res) => {
    const { ids, dryRun } = parseBody(BulkDeleteTestsRequest, req.body);
    res.json(await s.bulkDelete(ids, dryRun));
  });
  router.post('/tests/:id/duplicate', async (req, res) => {
    res.status(201).json(await s.duplicate(idOf(req), actorOf(res)));
  });

  router.post('/test-cases', async (req, res) => {
    res
      .status(201)
      .json(await s.createTestCase(parseBody(CreateTestCaseRequest, req.body), userOf(res)));
  });
  router.get('/test-cases/:id', async (req, res) => {
    res.json(await s.getTestCase(idOf(req)));
  });
  router.patch('/test-cases/:id', async (req, res) => {
    res.json(await s.updateTestCase(idOf(req), parseBody(UpdateTestCaseRequest, req.body)));
  });
  router.delete('/test-cases/:id', async (req, res) => {
    res.json(await s.delete('test-case', idOf(req)));
  });

  router.post('/workflows', async (req, res) => {
    res
      .status(201)
      .json(await s.createWorkflow(parseBody(CreateWorkflowRequest, req.body), actorOf(res)));
  });
  router.get('/workflows/:id', async (req, res) => {
    res.json(await s.getWorkflow(idOf(req)));
  });
  router.patch('/workflows/:id', async (req, res) => {
    res.json(
      await s.updateWorkflow(idOf(req), parseBody(UpdateWorkflowRequest, req.body), actorOf(res)),
    );
  });
  router.get('/workflows/:id/versions', async (req, res) => {
    res.json(await s.workflowVersions(idOf(req)));
  });
  router.get('/workflows/:id/versions/:version', async (req, res) => {
    res.json(await s.workflowVersion(idOf(req), versionOf(req)));
  });
  router.post('/workflows/:id/versions/:version/restore', async (req, res) => {
    const input = parseBody(RestoreWorkflowVersionRequest, req.body ?? {});
    res.json(await s.restoreWorkflowVersion(idOf(req), versionOf(req), input, actorOf(res)));
  });
  router.delete('/workflows/:id', async (req, res) => {
    res.json(await s.delete('workflow', idOf(req)));
  });

  router.post('/suites', async (req, res) => {
    res.status(201).json(await s.createSuite(parseBody(CreateSuiteRequest, req.body), userOf(res)));
  });
  router.get('/suites/:id', async (req, res) => {
    res.json(await s.getSuite(idOf(req)));
  });
  router.patch('/suites/:id', async (req, res) => {
    res.json(await s.updateSuite(idOf(req), parseBody(UpdateSuiteRequest, req.body)));
  });
  router.delete('/suites/:id', async (req, res) => {
    res.json(await s.delete('suite', idOf(req)));
  });

  return router;
}
