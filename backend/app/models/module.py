"""
Module model - nodes on the canvas
"""
from sqlalchemy import Column, String, Text, Integer, DateTime, ForeignKey, JSON
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from ..database import Base
import uuid


class Module(Base):
    __tablename__ = "modules"

    id = Column(String(50), primary_key=True, default=lambda: f"module-{uuid.uuid4().hex[:8]}")
    view_id = Column(String(50), ForeignKey("views.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(255), nullable=False)
    type = Column(String(100), default="default")
    category = Column(String(100), nullable=True)

    # Position on canvas
    x = Column(Integer, default=100)
    y = Column(Integer, default=100)
    width = Column(Integer, default=120)
    height = Column(Integer, default=60)

    # Visual properties
    color = Column(String(20), default="#3b82f6")
    icon = Column(String(50), nullable=True)

    # Module data
    description = Column(Text, nullable=True)
    properties = Column(JSON, default=dict)

    # For View Modules (references another view)
    linked_view_id = Column(String(50), ForeignKey("views.id", ondelete="SET NULL"), nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    view = relationship("View", back_populates="modules", foreign_keys=[view_id])
    linked_view = relationship("View", foreign_keys=[linked_view_id])

    def to_dict(self):
        return {
            "id": self.id,
            "viewId": self.view_id,
            "name": self.name,
            "type": self.type,
            "category": self.category,
            "x": self.x,
            "y": self.y,
            "width": self.width,
            "height": self.height,
            "color": self.color,
            "icon": self.icon,
            "description": self.description,
            "properties": self.properties or {},
            "linkedViewId": self.linked_view_id,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
            "updatedAt": self.updated_at.isoformat() if self.updated_at else None,
        }
