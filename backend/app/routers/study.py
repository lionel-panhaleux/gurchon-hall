"""Jeu d'étude du scan de cartes : `/etude` (Lot 22).

Une seule route est ouverte à tout compte, `PUT /etude/contributions/{id}`, qui
reçoit un scan tiré au sort sur l'appareil. Le reste demande le rôle `tester`,
et le rapatriement des étiquettes le rôle `admin`.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Path, Query, Request, Response

from app.models.enums import StudyPhotoSource, UserRole
from app.routers.common import (
    CONFLICT,
    FORBIDDEN_ORIGIN,
    FORBIDDEN_ROLE_OR_ORIGIN,
    INSUFFICIENT_STORAGE,
    NOT_FOUND,
    TOO_MANY_REQUESTS,
    UNAUTHENTICATED,
    CurrentUser,
    DbSession,
    no_content,
    require_role,
)
from app.schemas.study import (
    ScanContribution,
    StudyBenchLabelRead,
    StudyBenchRead,
    StudyPhotoCreate,
    StudyPhotoPage,
    StudyPhotoRead,
    StudyPhotoUpdate,
)
from app.services import study
from app.services.rate_limit import limiter, scan_contribution_rate_limit

router = APIRouter(prefix="/etude", tags=["étude"], responses=UNAUTHENTICATED)

PhotoId = Annotated[
    UUID, Path(description="Identifiant choisi par le client (UUID).")
]
TESTERS = [Depends(require_role(UserRole.TESTER))]
ADMINS = [Depends(require_role(UserRole.ADMIN))]


@router.put(
    "/contributions/{photo_id}",
    status_code=204,
    response_class=Response,
    operation_id="contributeScan",
    summary="Donner un scan à l'étude",
    description=(
        "Range la photo d'un scan validé ou corrigé, étiquetée par la réponse de "
        "l'utilisateur, sous les marques `user-submitted` et `beta`. **Aucun lien "
        "vers le compte n'est enregistré**, sauf si `contact` est vrai ; la date "
        "est ramenée au jour, et le journal des requêtes n'y note pas le compte. "
        "Une photo sans contact ne peut donc pas être retrouvée ensuite pour la "
        "personne qui l'a donnée. Rejouer le même envoi ne change rien."
    ),
    responses={
        **CONFLICT,
        **FORBIDDEN_ORIGIN,
        **TOO_MANY_REQUESTS,
        **INSUFFICIENT_STORAGE,
    },
)
# Une limite commune à toutes les photos : `limiter.limit` compterait par chemin,
# donc par identifiant.
@limiter.shared_limit(scan_contribution_rate_limit, scope="scan-contribution")
def contribute_scan(
    request: Request,
    response: Response,
    photo_id: PhotoId,
    payload: ScanContribution,
    db: DbSession,
    user: CurrentUser,
):
    # Lu par le journal des requêtes : il relierait la photo au compte.
    request.state.user_id = None
    study.contribute(db, str(photo_id), user, payload)
    return no_content(response)


@router.get(
    "/photos",
    response_model=StudyPhotoPage,
    operation_id="listStudyPhotos",
    summary="Photos du jeu d'étude",
    description=(
        "Les photos du testeur, ou toutes pour un administrateur, la plus récente "
        "d'abord."
    ),
    responses=FORBIDDEN_ROLE_OR_ORIGIN,
    dependencies=TESTERS,
)
def list_study_photos(
    db: DbSession,
    user: CurrentUser,
    source: StudyPhotoSource | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
):
    return study.list_photos(db, user, source=source, limit=limit, offset=offset)


@router.put(
    "/photos/{photo_id}",
    response_model=StudyPhotoRead,
    operation_id="addStudyPhoto",
    summary="Ajouter une photo au jeu d'étude",
    description="Rejouer le même envoi rend la photo déjà rangée.",
    responses={**CONFLICT, **FORBIDDEN_ROLE_OR_ORIGIN, **INSUFFICIENT_STORAGE},
    dependencies=TESTERS,
)
def add_study_photo(
    photo_id: PhotoId, payload: StudyPhotoCreate, db: DbSession, user: CurrentUser
):
    return study.add_photo(db, str(photo_id), user, payload)


@router.patch(
    "/photos/{photo_id}",
    response_model=StudyPhotoRead,
    operation_id="updateStudyPhoto",
    summary="Corriger l'étiquette d'une photo",
    responses={**NOT_FOUND, **FORBIDDEN_ROLE_OR_ORIGIN},
    dependencies=TESTERS,
)
def update_study_photo(
    photo_id: PhotoId, payload: StudyPhotoUpdate, db: DbSession, user: CurrentUser
):
    return study.relabel(db, str(photo_id), user, payload)


@router.delete(
    "/photos/{photo_id}",
    status_code=204,
    response_class=Response,
    operation_id="deleteStudyPhoto",
    summary="Supprimer une photo et son étiquette",
    responses={**NOT_FOUND, **FORBIDDEN_ROLE_OR_ORIGIN},
    dependencies=TESTERS,
)
def delete_study_photo(
    photo_id: PhotoId, response: Response, db: DbSession, user: CurrentUser
):
    study.delete_photo(db, str(photo_id), user)
    return no_content(response)


@router.get(
    "/photos/{photo_id}/image",
    response_class=Response,
    operation_id="readStudyPhotoImage",
    summary="L'image d'une photo, en JPEG",
    responses={
        200: {"content": {"image/jpeg": {}}, "description": "Image JPEG."},
        **NOT_FOUND,
        **FORBIDDEN_ROLE_OR_ORIGIN,
    },
    dependencies=TESTERS,
)
def read_study_photo_image(photo_id: PhotoId, db: DbSession, user: CurrentUser):
    return Response(
        study.photo_image(db, str(photo_id), user),
        media_type="image/jpeg",
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get(
    "/bancs",
    response_model=list[StudyBenchRead],
    operation_id="listStudyBenches",
    summary="Bancs de mesure et leur avancement",
    responses=FORBIDDEN_ROLE_OR_ORIGIN,
    dependencies=TESTERS,
)
def list_study_benches(db: DbSession):
    return study.list_benches(db)


@router.get(
    "/bancs/{name}/etiquettes",
    response_model=list[StudyBenchLabelRead],
    operation_id="listStudyBenchLabels",
    summary="Étiquettes d'un banc",
    description="Pour `npm run corpus:pull`, qui rapatrie le jeu d'étude.",
    responses={**NOT_FOUND, **FORBIDDEN_ROLE_OR_ORIGIN},
    dependencies=ADMINS,
)
def list_study_bench_labels(
    name: Annotated[str, Path(pattern=r"^[a-z0-9-]{1,32}$")], db: DbSession
):
    return study.bench_labels(db, name)
