# Spatial Views Backend

FastAPI backend for Spatial Views with PostgreSQL persistence.

## Quick Start

### Option 1: Docker Compose (Recommended)

From the project root:

```bash
docker-compose up -d
```

This starts:
- PostgreSQL on port 5432
- FastAPI backend on port 8001

### Option 2: Local Development

1. Create a PostgreSQL database:

```bash
createdb spatial_views
```

2. Create virtual environment and install dependencies:

```bash
cd backend
python -m venv venv
source venv/bin/activate  # or `venv\Scripts\activate` on Windows
pip install -r requirements.txt
```

3. Copy `.env.example` to `.env` and adjust settings:

```bash
cp .env.example .env
```

4. Run the server:

```bash
uvicorn app.main:app --reload --port 8001
```

## API Endpoints

### Projects
- `GET /api/v1/projects` - List all projects
- `GET /api/v1/projects/{id}` - Get project with views and features
- `POST /api/v1/projects` - Create project
- `PUT /api/v1/projects/{id}` - Update project
- `DELETE /api/v1/projects/{id}` - Delete project

### Views
- `GET /api/v1/views?project_id=xxx` - List views
- `GET /api/v1/views/{id}` - Get view with modules/connections
- `GET /api/v1/views/{id}/xml` - Get view as XML
- `POST /api/v1/views` - Create view
- `PUT /api/v1/views/{id}` - Update view
- `DELETE /api/v1/views/{id}` - Delete view

### Modules
- `GET /api/v1/modules?view_id=xxx` - List modules
- `GET /api/v1/modules/{id}` - Get module
- `POST /api/v1/modules` - Create module
- `PUT /api/v1/modules/{id}` - Update module
- `PUT /api/v1/modules/bulk` - Bulk update (positions)
- `DELETE /api/v1/modules/{id}` - Delete module

### Connections
- `GET /api/v1/connections?view_id=xxx` - List connections
- `POST /api/v1/connections` - Create connection
- `PUT /api/v1/connections/{id}` - Update connection
- `DELETE /api/v1/connections/{id}` - Delete connection

### Features
- `GET /api/v1/features?project_id=xxx` - List features
- `GET /api/v1/features/{id}` - Get feature
- `GET /api/v1/features/{id}/context` - Get feature with full context
- `POST /api/v1/features` - Create feature
- `PUT /api/v1/features/{id}` - Update feature
- `POST /api/v1/features/{id}/amend` - Add amendment
- `DELETE /api/v1/features/{id}` - Delete feature

### Docs
- `GET /api/v1/docs?project_id=xxx&feature_id=xxx&ai_context_only=true`
- `POST /api/v1/docs` - Create doc
- `PUT /api/v1/docs/{id}` - Update doc
- `DELETE /api/v1/docs/{id}` - Delete doc

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `DATABASE_URL` | `postgresql://spatial:spatial@localhost:5432/spatial_views` | Database connection |
| `API_PREFIX` | `/api/v1` | API route prefix |
| `DEBUG` | `true` | Enable debug logging |
| `CORS_ORIGINS` | `["http://localhost:3000", "http://localhost:3003"]` | Allowed origins |

## Integration

### MCP Server

The MCP server automatically uses the backend API when available:

```bash
# Set the API URL (optional, defaults to localhost:8001)
export SPATIAL_VIEWS_API_URL=http://localhost:8001/api/v1

# Run MCP server
node mcp-server/index.js
```

### Frontend

Update the frontend to use the API by setting:

```
NEXT_PUBLIC_API_URL=http://localhost:8001/api/v1
```

## Database Schema

```
projects
├── views
│   ├── modules
│   └── connections
├── features
│   └── docs
└── docs
```

All models include `created_at` and `updated_at` timestamps.
