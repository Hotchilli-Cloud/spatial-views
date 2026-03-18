"""
Doc model - documentation attached to features/projects
"""
from sqlalchemy import Column, String, Text, DateTime, ForeignKey, Enum, Boolean
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from ..database import Base
import uuid
import enum


class DocType(str, enum.Enum):
    spec = "spec"
    implementation = "implementation"
    changelog = "changelog"
    notes = "notes"
    guide = "guide"
    legacy = "legacy"


class Doc(Base):
    __tablename__ = "docs"

    id = Column(String(50), primary_key=True, default=lambda: f"doc-{uuid.uuid4().hex[:8]}")
    project_id = Column(String(50), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    feature_id = Column(String(50), ForeignKey("features.id", ondelete="SET NULL"), nullable=True)

    title = Column(String(255), nullable=False)
    content = Column(Text, nullable=True)
    doc_type = Column(Enum(DocType), default=DocType.notes)

    # For AI context
    ai_context = Column(Boolean, default=True)  # Should AI read this doc?

    # External file reference (optional)
    file_path = Column(String(500), nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    project = relationship("Project", back_populates="docs")
    feature = relationship("Feature", back_populates="docs")

    def to_dict(self):
        return {
            "id": self.id,
            "projectId": self.project_id,
            "featureId": self.feature_id,
            "title": self.title,
            "content": self.content,
            "docType": self.doc_type.value if self.doc_type else "notes",
            "aiContext": self.ai_context,
            "filePath": self.file_path,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
            "updatedAt": self.updated_at.isoformat() if self.updated_at else None,
        }
