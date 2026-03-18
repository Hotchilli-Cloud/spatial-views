"""
View API routes
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel
from typing import Optional, List
from ..database import get_db
from ..models import View, Project
from ..models.view import ViewType

router = APIRouter(prefix="/views", tags=["views"])


class ViewCreate(BaseModel):
    project_id: str
    name: str
    type: Optional[str] = "normal"
    description: Optional[str] = None


class ViewUpdate(BaseModel):
    name: Optional[str] = None
    type: Optional[str] = None
    description: Optional[str] = None


@router.get("")
def list_views(project_id: Optional[str] = None, db: Session = Depends(get_db)):
    """List views, optionally filtered by project"""
    query = db.query(View)
    if project_id:
        query = query.filter(View.project_id == project_id)
    views = query.all()
    return [v.to_dict() for v in views]


@router.get("/{view_id}")
def get_view(view_id: str, db: Session = Depends(get_db)):
    """Get a view by ID with modules and connections"""
    view = db.query(View).filter(View.id == view_id).first()
    if not view:
        raise HTTPException(status_code=404, detail="View not found")
    return view.to_dict()


@router.post("")
def create_view(view: ViewCreate, db: Session = Depends(get_db)):
    """Create a new view"""
    # Verify project exists
    project = db.query(Project).filter(Project.id == view.project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    view_type = ViewType(view.type) if view.type else ViewType.normal

    db_view = View(
        project_id=view.project_id,
        name=view.name,
        type=view_type,
        description=view.description,
    )
    db.add(db_view)
    db.commit()
    db.refresh(db_view)
    return db_view.to_dict()


@router.put("/{view_id}")
def update_view(view_id: str, view: ViewUpdate, db: Session = Depends(get_db)):
    """Update a view"""
    db_view = db.query(View).filter(View.id == view_id).first()
    if not db_view:
        raise HTTPException(status_code=404, detail="View not found")

    if view.name is not None:
        db_view.name = view.name
    if view.type is not None:
        db_view.type = ViewType(view.type)
    if view.description is not None:
        db_view.description = view.description

    db.commit()
    db.refresh(db_view)
    return db_view.to_dict()


@router.delete("/{view_id}")
def delete_view(view_id: str, db: Session = Depends(get_db)):
    """Delete a view and all its modules/connections"""
    db_view = db.query(View).filter(View.id == view_id).first()
    if not db_view:
        raise HTTPException(status_code=404, detail="View not found")

    db.delete(db_view)
    db.commit()
    return {"message": "View deleted"}


@router.get("/{view_id}/xml")
def get_view_xml(view_id: str, db: Session = Depends(get_db)):
    """Export view as XML in IVR-style format"""
    view = db.query(View).filter(View.id == view_id).first()
    if not view:
        raise HTTPException(status_code=404, detail="View not found")

    # Build XML
    xml_lines = ['<?xml version="1.0" encoding="UTF-8"?>']
    xml_lines.append(f'<View id="{view.id}" name="{view.name}" type="{view.type.value}">')

    for module in view.modules:
        xml_lines.append(f'  <Module id="{module.id}" name="{module.name}" type="{module.type}">')
        xml_lines.append(f'    <Position x="{module.x}" y="{module.y}" />')
        if module.description:
            xml_lines.append(f'    <Description>{module.description}</Description>')

        # Find outgoing connections
        outgoing = [c for c in view.connections if c.source_id == module.id]
        if outgoing:
            xml_lines.append('    <NextModule>')
            for conn in outgoing:
                target = next((m for m in view.modules if m.id == conn.target_id), None)
                if target:
                    if conn.conditions:
                        for cond in conn.conditions:
                            xml_lines.append(f'      <Condition Value="{cond.get("value", "")}" GoTo="{target.name}" />')
                    else:
                        label = conn.label or "default"
                        xml_lines.append(f'      <Condition Value="{label}" GoTo="{target.name}" />')
            xml_lines.append('    </NextModule>')

        xml_lines.append('  </Module>')

    xml_lines.append('</View>')
    return {"xml": "\n".join(xml_lines)}
