"""Jeu d'étude du scan de cartes : `/etude` (Lot 22).

Une photo voyage dans le corps JSON, en base64 : un seul format pour tout le
contrat, validé par Pydantic et typé côté client.
"""

from datetime import datetime
from enum import StrEnum
from typing import Annotated

from pydantic import Base64Bytes, Field, StringConstraints, model_validator

from app.models.enums import CaptureMode, ScanOutcome, StudyPhotoSource
from app.models.study import DEVICE_MAX_LENGTH, STUDY_NOTE_MAX_LENGTH
from app.schemas.base import MAX_DB_INT, UNSET, ReadModel, WriteModel

MAX_PHOTO_BASE64 = 8 * 1024 * 1024
"""Photo encodée : 8 Mio, soit 6 Mio d'image. nginx refuse un corps de plus de
10 Mo ; l'application réduit ses photos à 1600 px de petit côté."""

DbId = Annotated[int, Field(ge=1, le=MAX_DB_INT)]
LanguageCode = Annotated[str, StringConstraints(min_length=1, max_length=8)]
Zoom = Annotated[float, Field(gt=0, le=20)]
Angle = Annotated[float, Field(ge=-180, le=180)]
DeviceText = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=DEVICE_MAX_LENGTH)
]
Note = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=STUDY_NOTE_MAX_LENGTH)
]


class StudyCondition(StrEnum):
    """Ce qui rend une photo difficile (mêmes codes que `card-scan`)."""

    ANGLE = "angle"
    GLARE = "glare"
    SLEEVE = "sleeve"
    LOW_LIGHT = "low-light"
    BLUR = "blur"
    SET_NOT_LISTED = "set-not-listed"


class StudyShot(WriteModel):
    """L'image et les conditions de la prise, fixées à l'envoi."""

    photo: Annotated[Base64Bytes, Field(max_length=MAX_PHOTO_BASE64)] = Field(
        description=(
            "Photo JPEG en base64. Le serveur en retire toutes les métadonnées, "
            "position GPS comprise, avant de l'enregistrer."
        )
    )
    capture: CaptureMode | None = None
    zoom: Zoom | None = None
    straightened: Angle | None = Field(
        default=None, description="Angle dont la photo a été tournée, en degrés."
    )
    device: DeviceText | None = Field(
        default=None, description="Modèle du téléphone, s'il est connu."
    )
    browser: DeviceText | None = None


class ScanReadingWrite(WriteModel):
    """Ce que l'appareil avait lu ; nul pour ce qu'il n'a pas reconnu."""

    card_id: DbId | None = None
    card_set_id: DbId | None = None
    language_code: LanguageCode | None = None


class ScanContribution(StudyShot):
    """Un scan d'utilisateur donné à l'étude, avec la réponse qu'il a retenue."""

    card_id: DbId
    card_set_id: DbId
    language_code: LanguageCode
    outcome: ScanOutcome
    reading: ScanReadingWrite
    read_ms: Annotated[int, Field(ge=0, le=MAX_DB_INT)] | None = Field(
        default=None, description="Durée de la lecture sur l'appareil, en ms."
    )
    contact: bool = Field(
        default=False,
        description=(
            "Vrai si la personne accepte, pour cette photo, d'être recontactée. "
            "Son compte n'est relié à la photo que dans ce cas."
        ),
    )

    @model_validator(mode="after")
    def _contact_needs_a_correction(self) -> ScanContribution:
        if self.contact and self.outcome is not ScanOutcome.CORRECTED:
            raise ValueError("Le contact ne se propose que pour une correction.")
        return self


class StudyPhotoCreate(StudyShot):
    """Une photo prise pour l'étude, avec son étiquette."""

    card_id: DbId
    card_set_id: DbId | None = None
    language_code: LanguageCode | None = None
    conditions: list[StudyCondition] = Field(default=[], max_length=6)
    note: Note = ""


class StudyPhotoUpdate(WriteModel):
    """Correction d'une étiquette ; les conditions de la prise ne changent pas."""

    card_id: DbId = UNSET
    card_set_id: DbId | None = None
    language_code: LanguageCode | None = None
    conditions: list[StudyCondition] = Field(default=UNSET, max_length=6)
    note: Note = UNSET


class StudyReadingRead(ReadModel):
    card_id: int | None
    card_name: str | None
    card_set_id: int | None
    language_code: str | None


class StudyPersonRead(ReadModel):
    """Qui a pris la photo, ou accepte d'être recontacté."""

    username: str
    email: str


class StudyPhotoRead(ReadModel):
    id: str
    source: StudyPhotoSource
    beta: bool
    created_at: datetime = Field(
        description="Envoi, en UTC ; ramené au jour pour une photo d'utilisateur."
    )
    person: StudyPersonRead | None = Field(
        description=(
            "Auteur d'une photo d'étude, ou personne à recontacter pour une photo "
            "d'utilisateur ; nul sinon."
        )
    )
    card_id: int
    card_name: str
    card_set_id: int | None
    language_code: str | None
    conditions: list[StudyCondition]
    note: str
    outcome: ScanOutcome | None
    reading: StudyReadingRead | None
    read_ms: int | None
    capture: CaptureMode | None
    zoom: float | None
    straightened: float | None
    device: str | None
    browser: str | None


class StudyPhotoPage(ReadModel):
    items: list[StudyPhotoRead]
    total: int


class StudyBenchRead(ReadModel):
    """Un banc et son avancement : des effectifs, jamais une photo."""

    name: str
    label: str
    description: str
    target: int
    count: int
    user_submitted: int = Field(description="Dont photos d'utilisateurs.")


class StudyBenchReading(ReadModel):
    vekn_id: int | None
    set_code: str | None
    language: str | None


class StudyBenchLabelRead(ReadModel):
    """Une photo d'un banc, désignée par des codes stables hors de la base."""

    photo_id: str
    vekn_id: int
    set_code: str | None
    language: str | None = Field(
        description="Code en minuscules ; nul pour une langue inconnue ou « autre »."
    )
    note: str
    source: StudyPhotoSource
    beta: bool
    outcome: ScanOutcome | None
    reading: StudyBenchReading | None
    read_ms: int | None
    capture: CaptureMode | None
    zoom: float | None
    straightened: float | None
    device: str | None
    browser: str | None
