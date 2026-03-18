"""
View model - contains modules and connections
"""
from sqlalchemy import Column, String, Text, DateTime, ForeignKey, Enum
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from ..database import Base
import uuid
import enum


class ViewType(str, enum.Enum):
    normal = "normal"
    rules = "rules"
    helpFiles = "helpFiles"
    highLevel = "highLevel"


class View(Base):
    __tablename__ = "views"

    id = Column(String(50), primary_key=True, default=lambda: f"view-{uuid.uuid4().hex[:8]}")
    project_id = Column(String(50), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(255), nullable=False)
    type = Column(Enum(ViewType), default=ViewType.normal)
    description = Column(Text, nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    project = relationship("Project", back_populates="views")
    modules = relationship("Module", back_populates="view", cascade="all, delete-orphan")
    connections = relationship("Connection", back_populates="view", cascade="all, delete-orphan")

    def to_dict(self):
        return {
            "id": self.id,
            "projectId": self.project_id,
            "name": self.name,
            "type": self.type.value if self.type else "normal",
            "description": self.description,
            "modules": [m.to_dict() for m in self.modules],
            "connections": [c.to_dict() for c in self.connections],
            "createdAt": self.created_at.isoformat() if self.created_at else None,
            "updatedAt": self.updated_at.isoformat() if self.updated_at else None,
        }
