"""
Doc API routes
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel
from typing import Optional
from ..database import get_db
from ..models import Doc, Project, Feature
from ..models.doc import DocType

router = APIRouter(prefix="/docs", tags=["docs"])


class DocCreate(BaseModel):
    project_id: str
    title: str
    content: Optional[str] = None
    doc_type: Optional[str] = "notes"
    feature_id: Optional[str] = None
    ai_context: Optional[bool] = True
    file_path: Optional[str] = None


class DocUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    doc_type: Optional[str] = None
    feature_id: Optional[str] = None
    ai_context: Optional[bool] = None
    file_path: Optional[str] = None


@router.get("")
def list_docs(
    project_id: Optional[str] = None,
    feature_id: Optional[str] = None,
    ai_context_only: bool = False,
    db: Session = Depends(get_db)
):
    """List docs with optional filters"""
    query = db.query(Doc)
    if project_id:
        query = query.filter(Doc.project_id == project_id)
    if feature_id:
        query = query.filter(Doc.feature_id == feature_id)
    if ai_context_only:
        query = query.filter(Doc.ai_context == True)
    docs = query.all()
    return [d.to_dict() for d in docs]


@router.get("/{doc_id}")
def get_doc(doc_id: str, db: Session = Depends(get_db)):
    """Get a doc by ID"""
    doc = db.query(Doc).filter(Doc.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Doc not found")
    return doc.to_dict()


@router.post("")
def create_doc(doc: DocCreate, db: Session = Depends(get_db)):
    """Create a new doc"""
    # Verify project exists
    project = db.query(Project).filter(Project.id == doc.project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    # Verify feature exists if provided
    if doc.feature_id:
        feature = db.query(Feature).filter(Feature.id == doc.feature_id).first()
        if not feature:
            raise HTTPException(status_code=404, detail="Feature not found")

    doc_type = DocType(doc.doc_type) if doc.doc_type else DocType.notes

    db_doc = Doc(
        project_id=doc.project_id,
        feature_id=doc.feature_id,
        title=doc.title,
        content=doc.content,
        doc_type=doc_type,
        ai_context=doc.ai_context if doc.ai_context is not None else True,
        file_path=doc.file_path,
    )
    db.add(db_doc)
    db.commit()
    db.refresh(db_doc)
    return db_doc.to_dict()


@router.put("/{doc_id}")
def update_doc(doc_id: str, doc: DocUpdate, db: Session = Depends(get_db)):
    """Update a doc"""
    db_doc = db.query(Doc).filter(Doc.id == doc_id).first()
    if not db_doc:
        raise HTTPException(status_code=404, detail="Doc not found")

    if doc.title is not None:
        db_doc.title = doc.title
    if doc.content is not None:
        db_doc.content = doc.content
    if doc.doc_type is not None:
        db_doc.doc_type = DocType(doc.doc_type)
    if doc.feature_id is not None:
        db_doc.feature_id = doc.feature_id
    if doc.ai_context is not None:
        db_doc.ai_context = doc.ai_context
    if doc.file_path is not None:
        db_doc.file_path = doc.file_path

    db.commit()
    db.refresh(db_doc)
    return db_doc.to_dict()


@router.delete("/{doc_id}")
def delete_doc(doc_id: str, db: Session = Depends(get_db)):
    """Delete a doc"""
    db_doc = db.query(Doc).filter(Doc.id == doc_id).first()
    if not db_doc:
        raise HTTPException(status_code=404, detail="Doc not found")

    db.delete(db_doc)
    db.commit()
    return {"message": "Doc deleted"}
