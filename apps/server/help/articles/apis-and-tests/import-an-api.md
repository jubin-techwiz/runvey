---
id: import-an-api
title: Import an API
summary: Bring in an OpenAPI, Swagger or Postman definition so you can browse, try and test its endpoints.
collection: apis-and-tests
type: how-to
order: 1
keywords: [import, openapi, swagger, postman, collection, definition, spec, yaml, json, upload]
related: [apis, reimport-an-api, first-test]
---
An API in Runvey is a description of a service you test. Importing one lists its endpoints, ready to try and to turn into tests.

## Import from a URL, a file or pasted text

1. Go to **APIs** and choose **Import API**.
2. Under **Import from**, pick one:
   - **Definition or docs URL**: the spec's address, such as `https://api.example.com/openapi.json`, or the Swagger UI page that shows it. Runvey finds the definition.
   - **Definition file**: JSON or YAML, up to 30 MB.
   - **Definition**: paste the text.
   - **Postman collection**: a v2.x collection file.
3. Choose **Import API**. Runvey says how many endpoints it imported.

## What is supported

- OpenAPI 3 and Swagger (OpenAPI 2), in JSON or YAML.
- Postman collections v2.x. Folders become tags, and collection variables become the API's variables.

## After importing

Open the API to see its endpoints; see [Browse an API's endpoints](/help/apis). Give it an address in each environment on **Settings → Environments**, so requests know where to go. When the definition changes, [re-import it](/help/reimport-an-api) to review the changes first.

## What isn't possible

- GraphQL schemas, gRPC and WSDL/SOAP definitions can't be imported.
- An import doesn't create tests by itself. Use **New test → From an API** on **Tests**.
