# External API Proxy

Dynamic proxy service for external APIs in the Twinify platform. This service routes external API requests to the appropriate backend services (entity-management, assignment-management, etc.) with API key authentication.

## Configuration

Services are configured in `config.json` under the `services` object:

```json
{
  "services": {
    "entity-management": {
      "apiUrl": "http://localhost:4000",
      "basePath": "entity-management"
    },
    "assignment-management": {
      "apiUrl": "http://localhost:4000",
      "basePath": "assignment-management"
    }
  }
}
```

### Environment Variables

You can override service URLs using environment variables:
- `ENTITY_MANAGEMENT_URL` or `ENTITY_MANAGEMENT_API_URL`
- `ASSIGNMENT_MANAGEMENT_URL` or `ASSIGNMENT_MANAGEMENT_API_URL`

The environment variable format is: `{SERVICE_KEY}_URL` or `{SERVICE_KEY}_API_URL` where `SERVICE_KEY` is the service key in uppercase with hyphens replaced by underscores.

## Adding New Services

To add a new service, simply add it to the `services` object in `config.json`:

```json
{
  "services": {
    "new-service": {
      "apiUrl": "http://localhost:5000",
      "basePath": "new-service"
    }
  }
}
```

The proxy will automatically:
- Register the route: `/api/{basePath}/v{version}/external/*`
- Apply API key authentication
- Log requests and responses
- Handle errors

## API Endpoints

The proxy routes external API requests with the following pattern:
- **Pattern**: `/api/{service-base-path}/v{version}/external/*`
- **Examples**:
  - `/api/entity-management/v1/external/products`
  - `/api/assignment-management/v1/external/inboundassignment`

## Authentication

All external API requests require API key authentication:

- **Header**: `X-API-Key: twinify-dev-{uuid}`
- **OR**: `Authorization: Bearer twinify-dev-{uuid}`

The API key format must match: `twinify-dev-[a-f0-9-]{36}`

## Request Flow

1. Request arrives at proxy: `/api/{service}/v{version}/external/{endpoint}`
2. API key is validated via `verifyExternalApiKey` middleware
3. Request is forwarded to backend service: `{service-api-url}/{service}/v{version}/external/{endpoint}`
4. Response is logged and returned to client

## Port

Default port is `3000`. Override with `PORT` environment variable.

# demo-eternal-api-proxy
