"""Fichiers des photos d'étude (Lot 22) : `<STUDY_PHOTO_DIR>/<id>.jpg`.

Hors de la base et hors du clone en production (`docs/reference/deploiement.md`).
L'identifiant est un UUID validé par le schéma : il ne peut pas sortir du dossier.
"""

import os
import tempfile
from datetime import datetime
from pathlib import Path
from uuid import UUID

_BACKEND_DIR = Path(__file__).resolve().parents[2]
_DEFAULT_MAX_BYTES = 5 * 1024**3


def photo_dir() -> Path:
    return Path(os.getenv("STUDY_PHOTO_DIR") or _BACKEND_DIR / "study-photos")


def max_total_bytes() -> int:
    """Place totale des photos (`STUDY_PHOTO_MAX_BYTES`, 5 Gio par défaut)."""
    return int(os.getenv("STUDY_PHOTO_MAX_BYTES") or _DEFAULT_MAX_BYTES)


def photo_path(photo_id: str) -> Path:
    return photo_dir() / f"{UUID(photo_id)}.jpg"


def write_photo(photo_id: str, image: bytes, taken: datetime) -> None:
    """Écrit la photo d'un bloc : un arrêt en cours de route n'en laisse pas une
    moitié. Le fichier porte la date de la ligne, pas l'heure de l'envoi."""
    path = photo_path(photo_id)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=path.parent, prefix=".tmp-")
    try:
        with os.fdopen(handle, "wb") as file:
            file.write(image)
            file.flush()
            os.fsync(file.fileno())
        os.utime(temporary, (taken.timestamp(), taken.timestamp()))
        os.replace(temporary, path)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


def read_photo(photo_id: str) -> bytes | None:
    try:
        return photo_path(photo_id).read_bytes()
    except FileNotFoundError:
        return None


def delete_photo(photo_id: str) -> None:
    photo_path(photo_id).unlink(missing_ok=True)
