"""Bancs du jeu d'étude (Lot 22) : fonctions pures.

Une photo est étiquetée une fois, puis entre dans tous les bancs dont elle
remplit la règle. Les photos d'utilisateurs comptent dès l'envoi, dans leur banc
et dans les autres (décision du 2026-12-31) ; le rapport de `card-scan` sépare
les deux provenances.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass

from app.models.enums import StudyPhotoSource

TARGET = 100
"""Un objectif, pas une limite : les photos au-delà comptent aussi."""


@dataclass(frozen=True)
class BenchPhoto:
    """Ce qu'il faut savoir d'une photo pour la ranger dans les bancs."""

    id: str
    source: StudyPhotoSource
    language_code: str | None
    card_set_id: int | None
    company: str | None
    """Éditeur de l'extension étiquetée, d'après krcg."""
    printing_count: int
    """Nombre d'extensions où la carte a été imprimée."""
    has_conditions: bool


Selection = Callable[[Sequence[BenchPhoto]], list[BenchPhoto]]


@dataclass(frozen=True)
class Bench:
    name: str
    label: str
    description: str
    select: Selection


def _where(rule: Callable[[BenchPhoto], bool]) -> Selection:
    return lambda photos: [photo for photo in photos if rule(photo)]


def _in_language(code: str) -> Selection:
    return _where(lambda photo: photo.language_code == code)


def _balanced(photos: Sequence[BenchPhoto]) -> list[BenchPhoto]:
    """Autant d'anglaises que de françaises, plus au plus autant d'autres langues."""
    english = _in_language("EN")(photos)
    french = _in_language("FR")(photos)
    others = _where(lambda photo: photo.language_code not in (None, "EN", "FR"))(photos)
    size = min(len(english), len(french))
    chosen = {photo.id for group in (english, french, others) for photo in group[:size]}
    return [photo for photo in photos if photo.id in chosen]


def _is_old_print(photo: BenchPhoto) -> bool:
    """Éditeur autre que Paradox. Promo et POD n'en ont pas chez krcg : leurs
    photos ne comptent pas, faute de savoir."""
    return bool(photo.company) and not photo.company.startswith("Paradox")


BENCHES: tuple[Bench, ...] = (
    Bench("all", "Toutes", "Toutes les photos.", list),
    Bench(
        "users",
        "Utilisateurs",
        "Scans donnés par les utilisateurs, étiquetés par leur réponse.",
        _where(lambda photo: photo.source is StudyPhotoSource.USER_SUBMITTED),
    ),
    Bench("all-en", "Anglais", "Cartes en anglais.", _in_language("EN")),
    Bench("all-fr", "Français", "Cartes en français.", _in_language("FR")),
    Bench("all-es", "Espagnol", "Cartes en espagnol.", _in_language("ES")),
    Bench(
        "mixed",
        "Langues mêlées",
        "Autant de cartes anglaises que françaises, plus autant d'autres au plus.",
        _balanced,
    ),
    Bench(
        "set-extract",
        "Extension",
        "Extension connue, sur une carte imprimée dans au moins deux extensions.",
        _where(
            lambda photo: photo.card_set_id is not None and photo.printing_count >= 2
        ),
    ),
    Bench(
        "old-prints",
        "Anciennes impressions",
        "Extensions d'un éditeur antérieur à Paradox.",
        _where(_is_old_print),
    ),
    Bench(
        "hard",
        "Difficiles",
        "Au moins une condition cochée.",
        _where(lambda photo: photo.has_conditions),
    ),
)


def find_bench(name: str) -> Bench | None:
    return next((bench for bench in BENCHES if bench.name == name), None)
