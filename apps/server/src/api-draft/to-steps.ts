import { randomUUID } from 'node:crypto';
import type {
  ApiDraft,
  ApiDraftCall,
  CreateWorkflowRequest,
  WorkflowStep,
} from '@runvey/contracts';

// A draft becomes an ordinary API workflow.

const bodyText = (body: unknown): string | undefined =>
  body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);

// A call as an API step. The id is the call's unless given, so a preview's results line up with
// the draft.
export function callToStep(call: ApiDraftCall, id: string = call.id): WorkflowStep {
  const body = bodyText(call.body);
  return {
    id,
    name: call.name,
    enabled: true,
    continueOnFailure: false,
    type: 'api',
    apiId: null,
    request: {
      method: call.method,
      url: call.path,
      pathParams: {},
      query: call.queryParams,
      headers: call.headers,
      ...(body !== undefined ? { body } : {}),
    },
    assertions: call.assertions,
    extracts: call.extracts,
    poll: null,
  };
}

// The selected calls in the order given, with new step ids, and the draft's plain variables. A
// secret is never saved, whatever value came with it, not even empty: a workflow variable is
// applied over the environment's, so an empty one would hide the real value. The description
// names the secrets to set in an environment, where they are encrypted and go only to its hosts.
export function draftToWorkflow(name: string, draft: ApiDraft): CreateWorkflowRequest {
  const secrets = draft.variables.filter((v) => v.secret).map((v) => `{{${v.name}}}`);
  return {
    name,
    description: [
      'Made from the API calls behind a browser flow.',
      ...(secrets.length
        ? [`Give ${secrets.join(', ')} a value as a secret variable in your environment.`]
        : []),
    ].join(' '),
    tags: [],
    environmentId: null,
    variables: draft.variables
      .filter((v) => !v.secret)
      .map((v) => ({ name: v.name, value: v.value })),
    steps: draft.calls.filter((c) => c.include).map((c) => callToStep(c, randomUUID())),
  };
}
