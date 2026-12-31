import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, PERSONAL_WORKSPACE } from '@/test/fake-api.ts';
import { STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { runDetail, runStep } from '@/test/run-fixtures.ts';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const stamps = { createdAt: '2026-12-27T09:00:00.000Z', updatedAt: '2026-12-27T09:00:00.000Z' };

const request = (over: object = {}) => ({
  method: 'POST',
  url: '/pets/{petId}/photo',
  pathParams: { petId: '7' },
  query: {},
  headers: {},
  ...over,
});

const testCase = (over: object = {}) => ({
  id: 't1',
  name: 'Upload a pet photo',
  description: '',
  tags: [],
  apiId: null,
  environmentId: null,
  request: request(over),
  assertions: [],
  ...stamps,
});

const DOG = {
  field: 'file',
  fileId: 'f1',
  filename: 'dog-front.jpg',
  contentType: 'image/jpeg',
  sizeBytes: 421_888,
};

function server(tc: object, extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
    'GET /api/test-cases/t1': () => ({ body: tc }),
    'PATCH /api/test-cases/t1': (call) => ({
      body: { ...tc, ...(call.body as object), updatedAt: '2026-12-27T09:30:00.000Z' },
    }),
    'GET /api/runs': () => ({ body: { runs: [], total: 0 } }),
    ...extra,
  });
}

const openBody = async (u: ReturnType<typeof userEvent.setup>) => {
  await within(main()).findByRole('heading', { level: 1, name: 'Upload a pet photo' });
  await u.click(within(main()).getByRole('tab', { name: 'Body' }));
};

describe('form body', () => {
  it('adding a file uploads it and lists it with its size', async () => {
    const api = server(testCase({ form: { fields: [], files: [] } }), {
      'POST /api/request-files': () => ({
        status: 201,
        body: {
          id: 'f2',
          filename: 'kennel.png',
          contentType: 'image/png',
          sizeBytes: 2048,
          createdAt: stamps.createdAt,
        },
      }),
    });
    await renderApp('/tests/t1?kind=test-case');
    const u = userEvent.setup();
    await openBody(u);
    expect(within(main()).getByRole('radio', { name: 'Form' })).toBeChecked();
    const file = new File(['x'.repeat(2048)], 'kennel.png', { type: 'image/png' });
    await u.upload(within(main()).getByLabelText('File to add'), file);

    const upload = await waitFor(() => {
      const call = api.calls.find(
        (c) => c.method === 'POST' && c.path.startsWith('/api/request-files'),
      );
      expect(call).toBeDefined();
      return call;
    });
    expect(upload?.path).toBe('/api/request-files?filename=kennel.png');
    expect(upload?.body).toBe(file);
    expect(upload?.headers.get('content-type')).toBe('image/png');

    const files = within(main()).getByRole('table', { name: 'Files' });
    expect(await within(files).findByText('kennel.png')).toBeInTheDocument();
    expect(within(files).getByText('2 KB')).toBeInTheDocument();
    expect(within(files).getByLabelText('File 1 field name')).toHaveValue('file');

    await u.click(within(main()).getByRole('button', { name: 'Add field' }));
    await u.type(within(main()).getByLabelText('Field 1 name'), 'petName');
    await u.type(within(main()).getByLabelText('Field 1 value'), 'Rex');
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
        request: {
          form: {
            fields: [{ name: 'petName', value: 'Rex' }],
            files: [
              {
                field: 'file',
                fileId: 'f2',
                filename: 'kennel.png',
                contentType: 'image/png',
                sizeBytes: 2048,
              },
            ],
          },
        },
      }),
    );
    const patched = api.calls.find((c) => c.method === 'PATCH')?.body as {
      request: Record<string, unknown>;
    };
    expect(patched.request).not.toHaveProperty('body');
  });

  it('switching from a text body asks first', async () => {
    const api = server(testCase({ body: '{ "name": "Rex" }' }));
    await renderApp('/tests/t1?kind=test-case');
    const u = userEvent.setup();
    await openBody(u);
    expect(within(main()).getByRole('radio', { name: 'Text' })).toBeChecked();

    await u.click(within(main()).getByRole('radio', { name: 'Form' }));
    const ask = await screen.findByRole('alertdialog', {
      name: 'Switch to form fields? The text body will be removed.',
    });
    await u.click(within(ask).getByRole('button', { name: 'Keep the text body' }));
    expect(within(main()).getByRole('radio', { name: 'Text' })).toBeChecked();
    expect(within(main()).getByLabelText('Text body')).toHaveValue('{ "name": "Rex" }');

    await u.click(within(main()).getByRole('radio', { name: 'Form' }));
    await u.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Switch to form',
      }),
    );
    expect(within(main()).getByRole('radio', { name: 'Form' })).toBeChecked();
    expect(within(main()).getByRole('region', { name: 'Fields' })).toBeInTheDocument();
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
        request: { form: { fields: [], files: [] } },
      }),
    );
    const patched = api.calls.find((c) => c.method === 'PATCH')?.body as {
      request: Record<string, unknown>;
    };
    expect(patched.request).not.toHaveProperty('body');
  });

  it("a file over the limit shows the server's message", async () => {
    server(testCase({ form: { fields: [], files: [] } }), {
      'POST /api/request-files': () => ({
        status: 413,
        body: {
          error: { code: 'PAYLOAD_TOO_LARGE', message: 'Each file must be 10 MB or smaller.' },
        },
      }),
    });
    await renderApp('/tests/t1?kind=test-case');
    const u = userEvent.setup();
    await openBody(u);
    await u.upload(
      within(main()).getByLabelText('File to add'),
      new File(['x'], 'walkies.mov', { type: 'video/quicktime' }),
    );
    const alert = await within(main()).findByRole('alert');
    expect(alert).toHaveTextContent(
      "walkies.mov wasn't added: Each file must be 10 MB or smaller.",
    );
    await u.click(within(main()).getByRole('button', { name: 'Dismiss' }));
    expect(within(main()).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a viewer sees the form read-only', async () => {
    server(testCase({ form: { fields: [{ name: 'petName', value: 'Rex' }], files: [DOG] } }), {
      'GET /api/workspaces': () => ({
        body: { workspaces: [{ ...PERSONAL_WORKSPACE, role: 'viewer' }] },
      }),
    });
    await renderApp('/tests/t1?kind=test-case');
    await within(main()).findByRole('heading', { level: 1, name: 'Upload a pet photo' });
    // A viewer's editor sits in a disabled fieldset. Browsers still let its tabs be clicked (only
    // form controls are disabled), but user-event treats every element there as disabled, so this
    // sends the mouse-down Radix listens for directly.
    fireEvent.mouseDown(within(main()).getByRole('tab', { name: 'Body' }));
    const files = within(main()).getByRole('table', { name: 'Files' });
    expect(within(files).getByText('dog-front.jpg')).toBeInTheDocument();
    expect(within(files).getByText('412 KB')).toBeInTheDocument();
    expect(within(main()).getByLabelText('Field 1 value')).toBeDisabled();
    expect(within(files).getByRole('button', { name: 'Remove dog-front.jpg' })).toBeDisabled();
    expect(within(main()).getByRole('button', { name: 'Add file' })).toBeDisabled();
    expect(within(main()).getByRole('radio', { name: 'Text' })).toBeDisabled();
  });

  it('the same editor works in a test case and in an API step', async () => {
    const step = {
      id: 's1',
      name: 'Upload photo',
      type: 'api',
      enabled: true,
      continueOnFailure: false,
      apiId: null,
      request: request({ form: { fields: [], files: [DOG] } }),
      assertions: [],
      extracts: [],
      poll: null,
    };
    const workflow = {
      id: 'w1',
      name: 'Pets',
      description: '',
      tags: [],
      version: 1,
      lastChange: null,
      environmentId: null,
      variables: [],
      steps: [step],
      ...stamps,
    };
    const api = installFakeApi({
      'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
      'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
      'GET /api/workflows/w1': () => ({ body: workflow }),
      'PATCH /api/workflows/w1': (call) => ({
        body: { ...workflow, ...(call.body as object), updatedAt: '2026-12-27T09:30:00.000Z' },
      }),
      'GET /api/runs': () => ({ body: { runs: [], total: 0 } }),
      'GET /api/tests': () => ({ body: { tests: [], total: 0 } }),
    });
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Upload photo' }));
    const inspector = within(within(main()).getByRole('region', { name: 'Step 1 · Upload photo' }));
    await u.click(inspector.getByRole('tab', { name: 'Body' }));
    const files = inspector.getByRole('table', { name: 'Files' });
    await u.click(within(files).getByRole('button', { name: 'Remove dog-front.jpg' }));
    expect(within(files).queryByText('dog-front.jpg')).not.toBeInTheDocument();
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
        steps: [{ request: { form: { fields: [], files: [] } } }],
      }),
    );
  });

  it('a run step shows the form it sent', async () => {
    const sent = runStep({
      request: {
        method: 'POST',
        url: 'https://staging.example.test/pets/7/photo',
        headers: { 'content-type': 'multipart/form-data; boundary=x' },
        body: 'petName=Rex\nfile: dog-front.jpg (image/jpeg, 412 KB)',
        form: {
          fields: [{ name: 'petName', value: 'Rex' }],
          files: [
            {
              field: 'file',
              filename: 'dog-front.jpg',
              contentType: 'image/jpeg',
              sizeBytes: 421_888,
            },
          ],
        },
      },
    });
    installFakeApi({
      'GET /api/runs/r1': () => ({ body: runDetail({ id: 'r1' }, [sent]) }),
    });
    await renderApp('/runs/r1');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: new RegExp(sent.name) }));
    await u.click(within(main()).getByRole('tab', { name: 'Request' }));
    const form = within(main()).getByRole('region', { name: 'Form sent' });
    expect(within(form).getByText('petName')).toBeInTheDocument();
    expect(within(form).getByText('Rex')).toBeInTheDocument();
    expect(within(form).getByText('dog-front.jpg')).toBeInTheDocument();
    expect(within(form).getByText('412 KB')).toBeInTheDocument();
  });
});
