"""
Feature API routes
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel
from typing import Optional, List
from ..database import get_db
from ..models import Feature, Project, View
from ..models.feature import FeatureStatus

router = APIRouter(prefix="/features", tags=["features"])


class FeatureCreate(BaseModel):
    project_id: str
    name: str
    description: Optional[str] = None
    view_id: Optional[str] = None
    module_ids: Optional[List[str]] = None
    acceptance_criteria: Optional[List[str]] = None
    tags: Optional[List[str]] = None


class FeatureUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    status: Optional[str] = None
    view_id: Optional[str] = None
    module_ids: Optional[List[str]] = None
    acceptance_criteria: Optional[List[str]] = None
    tags: Optional[List[str]] = None


class AmendmentCreate(BaseModel):
    description: str
    changes: List[str]


@router.get("")
def list_features(project_id: Optional[str] = None, db: Session = Depends(get_db)):
    """List features, optionally filtered by project"""
    query = db.query(Feature)
    if project_id:
        query = query.filter(Feature.project_id == project_id)
    features = query.all()
    return [f.to_dict() for f in features]


@router.get("/{feature_id}")
def get_feature(feature_id: str, db: Session = Depends(get_db)):
    """Get a feature by ID"""
    feature = db.query(Feature).filter(Feature.id == feature_id).first()
    if not feature:
        raise HTTPException(status_code=404, detail="Feature not found")
    return feature.to_dict()


@router.get("/{feature_id}/context")
def get_feature_context(feature_id: str, db: Session = Depends(get_db)):
    """Get feature with full context for AI (modules, connections, docs)"""
    feature = db.query(Feature).filter(Feature.id == feature_id).first()
    if not feature:
        raise HTTPException(status_code=404, detail="Feature not found")

    context = feature.to_dict()

    # Add modules data
    if feature.view_id:
        view = db.query(View).filter(View.id == feature.view_id).first()
        if view:
            context["viewContext"] = {
                "name": view.name,
                "type": view.type.value,
                "modules": [m.to_dict() for m in view.modules if m.id in (feature.module_ids or [])],
                "connections": [c.to_dict() for c in view.connections
                               if c.source_id in (feature.module_ids or [])
                               or c.target_id in (feature.module_ids or [])],
            }

    return context


@router.post("")
def create_feature(feature: FeatureCreate, db: Session = Depends(get_db)):
    """Create a new feature"""
    # Verify project exists
    project = db.query(Project).filter(Project.id == feature.project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    db_feature = Feature(
        project_id=feature.project_id,
        name=feature.name,
        description=feature.description,
        view_id=feature.view_id,
        module_ids=feature.module_ids or [],
        acceptance_criteria=feature.acceptance_criteria or [],
        tags=feature.tags or [],
    )
    db.add(db_feature)
    db.commit()
    db.refresh(db_feature)
    return db_feature.to_dict()


@router.put("/{feature_id}")
def update_feature(feature_id: str, feature: FeatureUpdate, db: Session = Depends(get_db)):
    """Update a feature"""
    db_feature = db.query(Feature).filter(Feature.id == feature_id).first()
    if not db_feature:
        raise HTTPException(status_code=404, detail="Feature not found")

    if feature.name is not None:
        db_feature.name = feature.name
    if feature.description is not None:
        db_feature.description = feature.description
    if feature.status is not None:
        db_feature.status = FeatureStatus(feature.status)
    if feature.view_id is not None:
        db_feature.view_id = feature.view_id
    if feature.module_ids is not None:
        db_feature.module_ids = feature.module_ids
    if feature.acceptance_criteria is not None:
        db_feature.acceptance_criteria = feature.acceptance_criteria
    if feature.tags is not None:
        db_feature.tags = feature.tags

    db.commit()
    db.refresh(db_feature)
    return db_feature.to_dict()


@router.post("/{feature_id}/amend")
def amend_feature(feature_id: str, amendment: AmendmentCreate, db: Session = Depends(get_db)):
    """Add an amendment to a feature"""
    db_feature = db.query(Feature).filter(Feature.id == feature_id).first()
    if not db_feature:
        raise HTTPException(status_code=404, detail="Feature not found")

    from datetime import datetime

    # Increment version
    current_version = float(db_feature.version or "1.0")
    new_version = f"{current_version + 0.1:.1f}"

    amendments = db_feature.amendments or []
    amendments.append({
        "date": datetime.utcnow().isoformat(),
        "version": new_version,
        "description": amendment.description,
        "changes": amendment.changes,
    })

    db_feature.version = new_version
    db_feature.amendments = amendments

    db.commit()
    db.refresh(db_feature)
    return db_feature.to_dict()


@router.delete("/{feature_id}")
def delete_feature(feature_id: str, db: Session = Depends(get_db)):
    """Delete a feature"""
    db_feature = db.query(Feature).filter(Feature.id == feature_id).first()
    if not db_feature:
        raise HTTPException(status_code=404, detail="Feature not found")

    db.delete(db_feature)
    db.commit()
    return {"message": "Feature deleted"}
