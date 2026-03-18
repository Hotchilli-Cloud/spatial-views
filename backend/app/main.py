"""
Spatial Views Backend API
"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .config import get_settings
from .database import engine, Base
from .routers import projects, views, modules, connections, features, docs

settings = get_settings()

# Create tables
Base.metadata.create_all(bind=engine)

app = FastAPI(
    title="Spatial Views API",
    description="Backend API for Spatial Views - Visual Architecture Builder",
    version="1.0.0",
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Include routers
app.include_router(projects.router, prefix=settings.api_prefix)
app.include_router(views.router, prefix=settings.api_prefix)
app.include_router(modules.router, prefix=settings.api_prefix)
app.include_router(connections.router, prefix=settings.api_prefix)
app.include_router(features.router, prefix=settings.api_prefix)
app.include_router(docs.router, prefix=settings.api_prefix)


@app.get("/")
def root():
    return {"message": "Spatial Views API", "version": "1.0.0"}


@app.get("/health")
def health():
    return {"status": "healthy"}
