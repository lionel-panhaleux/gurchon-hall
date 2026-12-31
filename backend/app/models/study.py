"""Jeu d'étude du scan de cartes (Lot 22, `docs/lots/22-scan-beta/decisions.md`).

Une table, `study_photo` : une photo de carte, son étiquette et les conditions
de la prise. L'image elle-même est un fichier (`app.services.study_storage`),
hors de la base, pour que les sauvegardes quotidiennes ne la recopient pas.

* **Identifiant choisi par le client** (UUID) : un envoi rejoué après une
  coupure ne fait pas de doublon.
* **`user_id`** n'a pas le même sens selon `source`. Sur une photo `study`,
  c'est la personne qui l'a prise (nul si elle n'a pas de compte ici). Sur une
  photo `user-submitted`, il est nul, sauf si la personne a accepté, pour cette
  photo, d'être recontactée.
* **`beta`** : la photo date de la bêta du scan.
* **Lecture** (`read_*`) : ce que l'appareil avait proposé, à côté de la
  réponse retenue (`card_id`, `card_set_id`, `language_code`).
* **`created_at`** est ramené au jour pour une photo `user-submitted` : à la
  seconde près, l'heure la relierait au compte par le journal des requêtes.
"""

from sqlalchemy import JSON, CheckConstraint, Float, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.account import UserAccount
from app.models.base import Base, TimestampMixin
from app.models.catalog import Card
from app.models.enums import CaptureMode, ScanOutcome, StudyPhotoSource, enum_column
from app.models.reference import CardSet

STUDY_NOTE_MAX_LENGTH = 200
DEVICE_MAX_LENGTH = 80


class StudyPhoto(Base, TimestampMixin):
    """Une photo du jeu d'étude et son étiquette."""

    __tablename__ = "study_photo"
    __table_args__ = (
        CheckConstraint("bytes > 0", name="bytes_positive"),
        # Une photo prise pour l'étude n'a ni lecture ni verdict ; un scan
        # d'utilisateur a toujours un verdict.
        CheckConstraint(
            "(source = 'user-submitted') = (outcome IS NOT NULL)",
            name="outcome_iff_user_submitted",
        ),
        Index("ix_study_photo_user_id", "user_id"),
        Index("ix_study_photo_created_at", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    source: Mapped[StudyPhotoSource] = mapped_column(
        enum_column(StudyPhotoSource, "study_photo_source")
    )
    beta: Mapped[bool] = mapped_column()
    user_id: Mapped[int | None] = mapped_column(ForeignKey("user_account.id"))

    card_id: Mapped[int] = mapped_column(ForeignKey("card.id"))
    card_set_id: Mapped[int | None] = mapped_column(ForeignKey("card_set.id"))
    language_code: Mapped[str | None] = mapped_column(ForeignKey("language.code"))
    conditions: Mapped[list[str]] = mapped_column(JSON, default=list)
    note: Mapped[str] = mapped_column(String(STUDY_NOTE_MAX_LENGTH), default="")

    outcome: Mapped[ScanOutcome | None] = mapped_column(
        enum_column(ScanOutcome, "scan_outcome")
    )
    read_card_id: Mapped[int | None] = mapped_column(ForeignKey("card.id"))
    read_card_set_id: Mapped[int | None] = mapped_column(ForeignKey("card_set.id"))
    read_language_code: Mapped[str | None] = mapped_column(ForeignKey("language.code"))
    read_ms: Mapped[int | None] = mapped_column()

    capture: Mapped[CaptureMode | None] = mapped_column(
        enum_column(CaptureMode, "capture_mode")
    )
    zoom: Mapped[float | None] = mapped_column(Float())
    straightened: Mapped[float | None] = mapped_column(Float())
    device: Mapped[str | None] = mapped_column(String(DEVICE_MAX_LENGTH))
    browser: Mapped[str | None] = mapped_column(String(DEVICE_MAX_LENGTH))

    sha256: Mapped[str] = mapped_column(String(64))
    bytes: Mapped[int] = mapped_column()

    user: Mapped[UserAccount | None] = relationship()
    card: Mapped[Card] = relationship(foreign_keys=[card_id])
    card_set: Mapped[CardSet | None] = relationship(foreign_keys=[card_set_id])
    read_card: Mapped[Card | None] = relationship(foreign_keys=[read_card_id])
    read_card_set: Mapped[CardSet | None] = relationship(
        foreign_keys=[read_card_set_id]
    )
