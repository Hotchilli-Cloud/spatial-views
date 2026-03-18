"""
Feature model - groups of modules representing a feature
"""
from sqlalchemy import Column, String, Text, DateTime, ForeignKey, JSON, Enum
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from ..database import Base
import uuid
import enum


class FeatureStatus(str, enum.Enum):
    planning = "planning"
    in_progress = "in_progress"
    review = "review"
    done = "done"


class Feature(Base):
    __tablename__ = "features"

    id = Column(String(50), primary_key=True, default=lambda: f"feature-{uuid.uuid4().hex[:8]}")
    project_id = Column(String(50), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    view_id = Column(String(50), ForeignKey("views.id", ondelete="SET NULL"), nullable=True)

    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    status = Column(Enum(FeatureStatus), default=FeatureStatus.planning)

    # Modules that belong to this feature
    module_ids = Column(JSON, default=list)

    # Feature metadata
    acceptance_criteria = Column(JSON, default=list)
    tags = Column(JSON, default=list)

    # Version history for amendments
    version = Column(String(20), default="1.0")
    amendments = Column(JSON, default=list)  # [{date, description, changes}]

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    project = relationship("Project", back_populates="features")
    view = relationship("View")
    docs = relationship("Doc", back_populates="feature", cascade="all, delete-orphan")

    def to_dict(self):
        return {
            "id": self.id,
            "projectId": self.project_id,
            "viewId": self.view_id,
            "name": self.name,
            "description": self.description,
            "status": self.status.value if self.status else "planning",
            "moduleIds": self.module_ids or [],
            "acceptanceCriteria": self.acceptance_criteria or [],
            "tags": self.tags or [],
            "version": self.version,
            "amendments": self.amendments or [],
            "docs": [d.to_dict() for d in self.docs],
            "createdAt": self.created_at.isoformat() if self.created_at else None,
            "updatedAt": self.updated_at.isoformat() if self.updated_at else None,
        }
