"""
Module API routes
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel
from typing import Optional, Dict, Any
from ..database import get_db
from ..models import Module, View

router = APIRouter(prefix="/modules", tags=["modules"])


class ModuleCreate(BaseModel):
    view_id: str
    name: str
    type: Optional[str] = "default"
    category: Optional[str] = None
    x: Optional[int] = 100
    y: Optional[int] = 100
    width: Optional[int] = 120
    height: Optional[int] = 60
    color: Optional[str] = "#3b82f6"
    icon: Optional[str] = None
    description: Optional[str] = None
    properties: Optional[Dict[str, Any]] = None
    linked_view_id: Optional[str] = None


class ModuleUpdate(BaseModel):
    name: Optional[str] = None
    type: Optional[str] = None
    category: Optional[str] = None
    x: Optional[int] = None
    y: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None
    color: Optional[str] = None
    icon: Optional[str] = None
    description: Optional[str] = None
    properties: Optional[Dict[str, Any]] = None
    linked_view_id: Optional[str] = None


class ModuleBulkUpdate(BaseModel):
    modules: list[ModuleUpdate]


@router.get("")
def list_modules(view_id: Optional[str] = None, db: Session = Depends(get_db)):
    """List modules, optionally filtered by view"""
    query = db.query(Module)
    if view_id:
        query = query.filter(Module.view_id == view_id)
    modules = query.all()
    return [m.to_dict() for m in modules]


@router.get("/{module_id}")
def get_module(module_id: str, db: Session = Depends(get_db)):
    """Get a module by ID"""
    module = db.query(Module).filter(Module.id == module_id).first()
    if not module:
        raise HTTPException(status_code=404, detail="Module not found")
    return module.to_dict()


@router.post("")
def create_module(module: ModuleCreate, db: Session = Depends(get_db)):
    """Create a new module"""
    # Verify view exists
    view = db.query(View).filter(View.id == module.view_id).first()
    if not view:
        raise HTTPException(status_code=404, detail="View not found")

    db_module = Module(
        view_id=module.view_id,
        name=module.name,
        type=module.type,
        category=module.category,
        x=module.x,
        y=module.y,
        width=module.width,
        height=module.height,
        color=module.color,
        icon=module.icon,
        description=module.description,
        properties=module.properties or {},
        linked_view_id=module.linked_view_id,
    )
    db.add(db_module)
    db.commit()
    db.refresh(db_module)
    return db_module.to_dict()


@router.put("/{module_id}")
def update_module(module_id: str, module: ModuleUpdate, db: Session = Depends(get_db)):
    """Update a module"""
    db_module = db.query(Module).filter(Module.id == module_id).first()
    if not db_module:
        raise HTTPException(status_code=404, detail="Module not found")

    for field in ['name', 'type', 'category', 'x', 'y', 'width', 'height',
                  'color', 'icon', 'description', 'properties', 'linked_view_id']:
        value = getattr(module, field, None)
        if value is not None:
            setattr(db_module, field, value)

    db.commit()
    db.refresh(db_module)
    return db_module.to_dict()


@router.put("/bulk")
def bulk_update_modules(updates: list[dict], db: Session = Depends(get_db)):
    """Bulk update multiple modules (for drag operations)"""
    results = []
    for update in updates:
        module_id = update.get("id")
        if not module_id:
            continue

        db_module = db.query(Module).filter(Module.id == module_id).first()
        if db_module:
            for field in ['x', 'y', 'width', 'height']:
                if field in update:
                    setattr(db_module, field, update[field])
            results.append(module_id)

    db.commit()
    return {"updated": results}


@router.delete("/{module_id}")
def delete_module(module_id: str, db: Session = Depends(get_db)):
    """Delete a module"""
    db_module = db.query(Module).filter(Module.id == module_id).first()
    if not db_module:
        raise HTTPException(status_code=404, detail="Module not found")

    db.delete(db_module)
    db.commit()
    return {"message": "Module deleted"}
