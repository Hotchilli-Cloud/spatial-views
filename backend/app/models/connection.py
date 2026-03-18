"""
Connection model - edges between modules
"""
from sqlalchemy import Column, String, Text, DateTime, ForeignKey, Enum, JSON
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from ..database import Base
import uuid
import enum


class LineType(str, enum.Enum):
    solid = "solid"      # Real path
    dashed = "dashed"    # Functional path
    dotted = "dotted"    # Data path


class Connection(Base):
    __tablename__ = "connections"

    id = Column(String(50), primary_key=True, default=lambda: f"conn-{uuid.uuid4().hex[:8]}")
    view_id = Column(String(50), ForeignKey("views.id", ondelete="CASCADE"), nullable=False)

    # Source and target modules
    source_id = Column(String(50), ForeignKey("modules.id", ondelete="CASCADE"), nullable=False)
    target_id = Column(String(50), ForeignKey("modules.id", ondelete="CASCADE"), nullable=False)

    # Connection metadata
    label = Column(String(255), nullable=True)
    line_type = Column(Enum(LineType), default=LineType.solid)
    color = Column(String(20), default="#6b7280")

    # Conditions for IVR-style flows
    conditions = Column(JSON, default=list)  # [{value: "1", label: "Option 1"}, ...]

    # Result label (for condition branches)
    result = Column(String(255), nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    view = relationship("View", back_populates="connections")
    source_module = relationship("Module", foreign_keys=[source_id])
    target_module = relationship("Module", foreign_keys=[target_id])

    def to_dict(self):
        return {
            "id": self.id,
            "viewId": self.view_id,
            "sourceId": self.source_id,
            "targetId": self.target_id,
            "label": self.label,
            "lineType": self.line_type.value if self.line_type else "solid",
            "color": self.color,
            "conditions": self.conditions or [],
            "result": self.result,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
            "updatedAt": self.updated_at.isoformat() if self.updated_at else None,
        }
