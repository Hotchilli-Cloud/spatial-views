"""
Connection API routes
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel
from typing import Optional, List, Dict, Any
from ..database import get_db
from ..models import Connection, View, Module
from ..models.connection import LineType

router = APIRouter(prefix="/connections", tags=["connections"])


class ConnectionCreate(BaseModel):
    view_id: str
    source_id: str
    target_id: str
    label: Optional[str] = None
    line_type: Optional[str] = "solid"
    color: Optional[str] = "#6b7280"
    conditions: Optional[List[Dict[str, Any]]] = None
    result: Optional[str] = None


class ConnectionUpdate(BaseModel):
    label: Optional[str] = None
    line_type: Optional[str] = None
    color: Optional[str] = None
    conditions: Optional[List[Dict[str, Any]]] = None
    result: Optional[str] = None


@router.get("")
def list_connections(view_id: Optional[str] = None, db: Session = Depends(get_db)):
    """List connections, optionally filtered by view"""
    query = db.query(Connection)
    if view_id:
        query = query.filter(Connection.view_id == view_id)
    connections = query.all()
    return [c.to_dict() for c in connections]


@router.get("/{connection_id}")
def get_connection(connection_id: str, db: Session = Depends(get_db)):
    """Get a connection by ID"""
    connection = db.query(Connection).filter(Connection.id == connection_id).first()
    if not connection:
        raise HTTPException(status_code=404, detail="Connection not found")
    return connection.to_dict()


@router.post("")
def create_connection(connection: ConnectionCreate, db: Session = Depends(get_db)):
    """Create a new connection"""
    # Verify view and modules exist
    view = db.query(View).filter(View.id == connection.view_id).first()
    if not view:
        raise HTTPException(status_code=404, detail="View not found")

    source = db.query(Module).filter(Module.id == connection.source_id).first()
    target = db.query(Module).filter(Module.id == connection.target_id).first()
    if not source or not target:
        raise HTTPException(status_code=404, detail="Source or target module not found")

    line_type = LineType(connection.line_type) if connection.line_type else LineType.solid

    db_connection = Connection(
        view_id=connection.view_id,
        source_id=connection.source_id,
        target_id=connection.target_id,
        label=connection.label,
        line_type=line_type,
        color=connection.color,
        conditions=connection.conditions or [],
        result=connection.result,
    )
    db.add(db_connection)
    db.commit()
    db.refresh(db_connection)
    return db_connection.to_dict()


@router.put("/{connection_id}")
def update_connection(connection_id: str, connection: ConnectionUpdate, db: Session = Depends(get_db)):
    """Update a connection"""
    db_connection = db.query(Connection).filter(Connection.id == connection_id).first()
    if not db_connection:
        raise HTTPException(status_code=404, detail="Connection not found")

    if connection.label is not None:
        db_connection.label = connection.label
    if connection.line_type is not None:
        db_connection.line_type = LineType(connection.line_type)
    if connection.color is not None:
        db_connection.color = connection.color
    if connection.conditions is not None:
        db_connection.conditions = connection.conditions
    if connection.result is not None:
        db_connection.result = connection.result

    db.commit()
    db.refresh(db_connection)
    return db_connection.to_dict()


@router.delete("/{connection_id}")
def delete_connection(connection_id: str, db: Session = Depends(get_db)):
    """Delete a connection"""
    db_connection = db.query(Connection).filter(Connection.id == connection_id).first()
    if not db_connection:
        raise HTTPException(status_code=404, detail="Connection not found")

    db.delete(db_connection)
    db.commit()
    return {"message": "Connection deleted"}
