"""Jeu d'étude du scan de cartes (Lot 22).

Deux entrées : le scan d'un utilisateur (`contribute`), rangé sans lien vers son
compte sauf accord ponctuel, et la photo prise par un testeur (`add_photo`). Un
testeur ne voit que ses photos ; un administrateur les voit toutes. Celle d'un
autre répond comme une photo absente (404).
"""

import hashlib
from collections.abc import Sequence
from datetime import UTC, datetime

from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session, joinedload

from app.models import (
    Card,
    CardPrinting,
    CardSet,
    Language,
    StudyPhoto,
    StudyPhotoSource,
    UserAccount,
)
from app.models.enums import UserRole
from app.schemas.study import (
    ScanContribution,
    StudyBenchLabelRead,
    StudyBenchRead,
    StudyBenchReading,
    StudyPersonRead,
    StudyPhotoCreate,
    StudyPhotoPage,
    StudyPhotoRead,
    StudyPhotoUpdate,
    StudyReadingRead,
)
from app.services import study_storage
from app.services.errors import (
    ConflictError,
    InvalidRequestError,
    NotFoundError,
    StorageFullError,
)
from app.services.jpeg import InvalidJpegError, strip_jpeg_metadata
from app.services.study_benches import BENCHES, TARGET, BenchPhoto, find_bench

PHOTO_NOT_FOUND = "Photo introuvable."
OTHER_LANGUAGE = "XX"


# --------------------------------------------------------------------------
# Entrées
# --------------------------------------------------------------------------


def contribute(
    db: Session, photo_id: str, user: UserAccount, payload: ScanContribution
) -> None:
    """Range le scan d'un utilisateur. Rejouer le même envoi ne change rien."""
    reading = payload.reading
    _check_label(db, payload.card_id, payload.card_set_id, payload.language_code)
    _check_reading(db, reading.card_id, reading.card_set_id, reading.language_code)
    today = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    row = StudyPhoto(
        id=photo_id,
        source=StudyPhotoSource.USER_SUBMITTED,
        beta=True,
        user_id=user.id if payload.contact else None,
        read_card_id=reading.card_id,
        read_card_set_id=reading.card_set_id,
        read_language_code=reading.language_code,
        created_at=today,
        updated_at=today,
        **payload.model_dump(exclude={"photo", "reading", "contact"}),
    )
    store(db, row, payload.photo)


def add_photo(
    db: Session, photo_id: str, user: UserAccount, payload: StudyPhotoCreate
) -> StudyPhotoRead:
    """Range une photo prise pour l'étude, au nom de la personne qui l'envoie."""
    _check_label(db, payload.card_id, payload.card_set_id, payload.language_code)
    now = datetime.now(UTC)
    row = StudyPhoto(
        id=photo_id,
        source=StudyPhotoSource.STUDY,
        beta=False,
        user_id=user.id,
        created_at=now,
        updated_at=now,
        **payload.model_dump(exclude={"photo"}),
    )
    return _read(store(db, row, payload.photo))


def store(db: Session, row: StudyPhoto, photo: bytes) -> StudyPhoto:
    """Écrit l'image puis sa ligne ; rend la ligne déjà là si l'envoi se répète."""
    try:
        image = strip_jpeg_metadata(photo)
    except InvalidJpegError as error:
        raise InvalidRequestError(str(error), ("body", "photo")) from error
    row.sha256 = hashlib.sha256(image).hexdigest()
    row.bytes = len(image)

    existing = db.get(StudyPhoto, row.id)
    if existing is not None:
        same = (existing.sha256, existing.source) == (row.sha256, row.source)
        # Une photo sans personne vient d'une contribution anonyme : rien à comparer.
        if same and existing.user_id in (None, row.user_id):
            return existing
        raise ConflictError("Cet identifiant désigne déjà une autre photo.")

    used = db.scalar(select(func.coalesce(func.sum(StudyPhoto.bytes), 0)))
    if used + row.bytes > study_storage.max_total_bytes():
        raise StorageFullError("La place réservée aux photos d'étude est prise.")
    study_storage.write_photo(row.id, image, row.created_at)
    db.add(row)
    try:
        db.commit()
    except Exception:
        db.rollback()
        # Deux envois simultanés du même identifiant : l'image est à l'autre.
        if db.get(StudyPhoto, row.id) is None:
            study_storage.delete_photo(row.id)
        raise
    return row


def _check_label(
    db: Session, card_id: int, card_set_id: int | None, language_code: str | None
) -> None:
    """L'étiquette désigne une carte du catalogue, imprimée dans l'extension."""
    if db.get(Card, card_id) is None:
        raise InvalidRequestError("Carte inconnue.", ("body", "card_id"))
    if card_set_id is not None and not db.scalar(
        select(CardPrinting.id).where(
            CardPrinting.card_id == card_id, CardPrinting.card_set_id == card_set_id
        )
    ):
        raise InvalidRequestError(
            "Cette carte n'a pas été imprimée dans cette extension.",
            ("body", "card_set_id"),
        )
    if language_code is not None and db.get(Language, language_code) is None:
        raise InvalidRequestError("Langue inconnue.", ("body", "language_code"))


def _check_reading(
    db: Session, card_id: int | None, card_set_id: int | None, language: str | None
) -> None:
    for model, key, field in (
        (Card, card_id, "card_id"),
        (CardSet, card_set_id, "card_set_id"),
        (Language, language, "language_code"),
    ):
        if key is not None and db.get(model, key) is None:
            raise InvalidRequestError(
                "Référence inconnue du catalogue.", ("body", "reading", field)
            )


# --------------------------------------------------------------------------
# Consultation et correction
# --------------------------------------------------------------------------


def _visible(query: Select, user: UserAccount) -> Select:
    if user.role.level >= UserRole.ADMIN.level:
        return query
    return query.where(StudyPhoto.user_id == user.id)


def _own_photo(db: Session, photo_id: str, user: UserAccount) -> StudyPhoto:
    query = _visible(select(StudyPhoto).where(StudyPhoto.id == photo_id), user)
    row = db.scalar(query)
    if row is None:
        raise NotFoundError(PHOTO_NOT_FOUND)
    return row


def list_photos(
    db: Session,
    user: UserAccount,
    *,
    source: StudyPhotoSource | None,
    limit: int,
    offset: int,
) -> StudyPhotoPage:
    """Les photos visibles, la plus récente d'abord."""
    query = _visible(select(StudyPhoto), user)
    if source is not None:
        query = query.where(StudyPhoto.source == source)
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.scalars(
        query.options(
            joinedload(StudyPhoto.card),
            joinedload(StudyPhoto.read_card),
            joinedload(StudyPhoto.user),
        )
        .order_by(StudyPhoto.created_at.desc(), StudyPhoto.id)
        .limit(limit)
        .offset(offset)
    )
    return StudyPhotoPage(items=[_read(row) for row in rows], total=total)


def relabel(
    db: Session, photo_id: str, user: UserAccount, payload: StudyPhotoUpdate
) -> StudyPhotoRead:
    row = _own_photo(db, photo_id, user)
    for name, value in payload.model_dump(exclude_unset=True).items():
        setattr(row, name, value)
    with db.no_autoflush:
        _check_label(db, row.card_id, row.card_set_id, row.language_code)
    db.commit()
    db.refresh(row)
    return _read(row)


def delete_photo(db: Session, photo_id: str, user: UserAccount) -> None:
    """La ligne d'abord : un arrêt entre les deux laisse un fichier que plus rien
    ne cite, jamais une étiquette sans image."""
    db.delete(_own_photo(db, photo_id, user))
    db.commit()
    study_storage.delete_photo(photo_id)


def photo_image(db: Session, photo_id: str, user: UserAccount) -> bytes:
    image = study_storage.read_photo(_own_photo(db, photo_id, user).id)
    if image is None:
        raise NotFoundError(PHOTO_NOT_FOUND)
    return image


def _read(row: StudyPhoto) -> StudyPhotoRead:
    reading = None
    if row.source is StudyPhotoSource.USER_SUBMITTED:
        reading = StudyReadingRead(
            card_id=row.read_card_id,
            card_name=row.read_card.name if row.read_card else None,
            card_set_id=row.read_card_set_id,
            language_code=row.read_language_code,
        )
    return StudyPhotoRead(
        person=StudyPersonRead.model_validate(row.user) if row.user else None,
        card_name=row.card.name,
        reading=reading,
        **_same_fields(
            row,

            "id source beta created_at card_id card_set_id language_code conditions "
            "note outcome",
        ),
        **_shot(row),
    )


def _same_fields(row: StudyPhoto, names: str) -> dict:
    return {name: getattr(row, name) for name in names.split()}


def _shot(row: StudyPhoto) -> dict:
    return _same_fields(
        row, "read_ms capture zoom straightened device browser"
    )


# --------------------------------------------------------------------------
# Bancs
# --------------------------------------------------------------------------


def _bench_rows(db: Session) -> dict[str, StudyPhoto]:
    """Toutes les photos dans l'ordre d'envoi, avec ce que les bancs en lisent."""
    rows = db.scalars(
        select(StudyPhoto)
        .options(
            joinedload(StudyPhoto.card),
            joinedload(StudyPhoto.card_set),
            joinedload(StudyPhoto.read_card),
            joinedload(StudyPhoto.read_card_set),
        )
        .order_by(StudyPhoto.created_at, StudyPhoto.id)
    )
    return {row.id: row for row in rows}


def _bench_photos(db: Session, rows: Sequence[StudyPhoto]) -> list[BenchPhoto]:
    printings = dict(
        db.execute(
            select(CardPrinting.card_id, func.count())
            .where(CardPrinting.card_id.in_(select(StudyPhoto.card_id)))
            .group_by(CardPrinting.card_id)
        ).all()
    )
    return [
        BenchPhoto(
            id=row.id,
            source=row.source,
            language_code=row.language_code,
            card_set_id=row.card_set_id,
            company=row.card_set.company if row.card_set else None,
            printing_count=printings.get(row.card_id, 0),
            has_conditions=bool(row.conditions),
        )
        for row in rows
    ]


def list_benches(db: Session) -> list[StudyBenchRead]:
    photos = _bench_photos(db, list(_bench_rows(db).values()))
    benches = []
    for bench in BENCHES:
        chosen = bench.select(photos)
        benches.append(
            StudyBenchRead(
                name=bench.name,
                label=bench.label,
                description=bench.description,
                target=TARGET,
                count=len(chosen),
                user_submitted=sum(
                    photo.source is StudyPhotoSource.USER_SUBMITTED for photo in chosen
                ),
            )
        )
    return benches


def bench_labels(db: Session, name: str) -> list[StudyBenchLabelRead]:
    bench = find_bench(name)
    if bench is None:
        raise NotFoundError("Banc inconnu.")
    rows = _bench_rows(db)
    chosen = bench.select(_bench_photos(db, list(rows.values())))
    return [_bench_label(rows[photo.id]) for photo in chosen]


def _bench_language(code: str | None) -> str | None:
    """« Autre » n'est pas une langue que le banc pourrait deviner."""
    return None if code in (None, OTHER_LANGUAGE) else code.lower()


def _bench_label(row: StudyPhoto) -> StudyBenchLabelRead:
    reading = None
    if row.source is StudyPhotoSource.USER_SUBMITTED:
        reading = StudyBenchReading(
            vekn_id=row.read_card.vekn_id if row.read_card else None,
            set_code=row.read_card_set.abbrev if row.read_card_set else None,
            language=_bench_language(row.read_language_code),
        )
    note = " ".join(
        part
        for part in (
            f"[{', '.join(row.conditions)}]" if row.conditions else "",
            row.note,
        )
        if part
    )
    return StudyBenchLabelRead(
        photo_id=row.id,
        vekn_id=row.card.vekn_id,
        set_code=row.card_set.abbrev if row.card_set else None,
        language=_bench_language(row.language_code),
        note=note,
        source=row.source,
        beta=row.beta,
        outcome=row.outcome,
        reading=reading,
        **_shot(row),
    )
