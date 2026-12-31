"""Photos du jeu d'étude du scan, en ligne de commande (Lot 22).

Usage, depuis `backend/` :

    uv run python scripts/study_photos.py import <dossier> [--author NOM=ADRESSE]…
    uv run python scripts/study_photos.py purge --before AAAA-MM-JJ [--source S] [--yes]

**`import`** reprend les photos de l'outil de collecte (ocr-staging) : `<dossier>`
est son dossier de données, ou le dossier `photos` qu'il contient, avec un
`<id>.jpg` et un `<id>.json` par photo. Chaque photo garde son identifiant et sa
date : relancer la commande n'ajoute que ce qui manque. Rien n'est modifié dans
le dossier d'origine.

L'auteur d'une photo devient le compte de même adresse. `--author collecteur=<adresse>`
rattache un ancien nom à une adresse. Une photo dont l'auteur n'a pas de compte
est importée sans auteur : seuls les administrateurs la voient.

Une extension que le catalogue ignore (l'outil de collecte ajoutait des promos de
Black Chantry, aux codes `BC…`) n'empêche pas la reprise : la photo entre
sans extension, et son code d'origine s'ajoute à la note.

**`purge`** supprime les photos reçues avant une date, à la fin de l'étude. Sans
`--yes`, elle les compte et ne supprime rien.

La base est celle de `DATABASE_URL`, les images vont dans `STUDY_PHOTO_DIR`.
"""

import argparse
import json
import sys
from collections import Counter
from datetime import UTC, date, datetime, time
from pathlib import Path
from uuid import UUID

BACKEND_DIR = Path(__file__).resolve().parent.parent

# Permet d'exécuter le script directement, sans avoir installé le paquet `app`.
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.db.session import SessionLocal  # noqa: E402
from app.models import (  # noqa: E402
    Card,
    CardSet,
    StudyPhoto,
    StudyPhotoSource,
    UserAccount,
)
from app.models.enums import CaptureMode  # noqa: E402
from app.models.study import STUDY_NOTE_MAX_LENGTH  # noqa: E402
from app.schemas.account import normalize_email  # noqa: E402
from app.schemas.study import StudyCondition  # noqa: E402
from app.services import study, study_storage  # noqa: E402
from app.services.errors import DomainError  # noqa: E402


def _authors(pairs: list[str]) -> dict[str, str]:
    authors = {}
    for pair in pairs:
        name, separator, email = pair.partition("=")
        if not separator or not name or not email:
            raise SystemExit(f"--author attend NOM=ADRESSE, pas « {pair} ».")
        authors[name] = email
    return authors


def _account_id(db: Session, author: str | None, authors: dict[str, str]) -> int | None:
    if author is None:
        return None
    email = normalize_email(authors.get(author, author))
    return db.scalar(select(UserAccount.id).where(UserAccount.email == email))


def _row(db: Session, record: dict, authors: dict[str, str]) -> StudyPhoto:
    """La ligne d'une photo collectée. `ValueError` si le catalogue l'ignore."""
    card_id = db.scalar(select(Card.id).where(Card.vekn_id == record["cardId"]))
    if card_id is None:
        raise ValueError(f"carte {record['cardId']} absente du catalogue")
    set_code = record.get("setCode")
    card_set_id = db.scalar(select(CardSet.id).where(CardSet.abbrev == set_code))
    note = record.get("note", "")
    if set_code is not None and card_set_id is None:
        note = f"Extension {set_code}. {note}".strip()[:STUDY_NOTE_MAX_LENGTH]
    language = record.get("language")
    capture = record.get("capture")
    uploaded = datetime.fromisoformat(record["uploadedAt"])
    return StudyPhoto(
        id=str(UUID(record["id"])),
        source=StudyPhotoSource.STUDY,
        beta=False,
        user_id=_account_id(db, record.get("author"), authors),
        card_id=card_id,
        card_set_id=card_set_id,
        language_code=language.upper() if language else None,
        conditions=[StudyCondition(code) for code in record.get("conditions", [])],
        note=note,
        capture=CaptureMode(capture) if capture else None,
        zoom=record.get("zoom"),
        straightened=record.get("straightened"),
        created_at=uploaded,
        updated_at=uploaded,
    )


def import_photos(db: Session, folder: Path, authors: dict[str, str]) -> Counter[str]:
    """Importe les photos du dossier et rend le compte de chaque issue."""
    if (folder / "photos").is_dir():
        folder = folder / "photos"
    counts: Counter[str] = Counter()
    for label in sorted(folder.glob("*.json")):
        try:
            record = json.loads(label.read_text(encoding="utf-8"))
            row = _row(db, record, authors)
            if db.get(StudyPhoto, row.id) is not None:
                counts["déjà là"] += 1
                continue
            study.store(db, row, label.with_suffix(".jpg").read_bytes())
        except (DomainError, ValueError, KeyError, OSError) as error:
            counts["refusées"] += 1
            print(f"{label.stem} : {error}", file=sys.stderr)
            continue
        counts["importées"] += 1
        if row.user_id is None:
            counts["sans compte"] += 1
        if record.get("setCode") and row.card_set_id is None:
            counts["extension inconnue"] += 1
    return counts


def cmd_import(args: argparse.Namespace) -> int:
    if not args.folder.is_dir():
        print(f"Dossier introuvable : {args.folder}", file=sys.stderr)
        return 1
    with SessionLocal() as db:
        counts = import_photos(db, args.folder, _authors(args.author))
    for name in (
        "importées",
        "déjà là",
        "sans compte",
        "extension inconnue",
        "refusées",
    ):
        print(f"{name} : {counts[name]}")
    return 1 if counts["refusées"] else 0


def purge(
    db: Session, before: date, source: StudyPhotoSource | None, *, apply: bool
) -> int:
    limit = datetime.combine(before, time(), UTC)
    query = select(StudyPhoto).where(StudyPhoto.created_at < limit)
    if source is not None:
        query = query.where(StudyPhoto.source == source)
    rows = list(db.scalars(query))
    if apply:
        ids = [row.id for row in rows]
        for row in rows:
            db.delete(row)
        db.commit()
        for photo_id in ids:
            study_storage.delete_photo(photo_id)
    return len(rows)


def cmd_purge(args: argparse.Namespace) -> int:
    source = StudyPhotoSource(args.source) if args.source else None
    with SessionLocal() as db:
        count = purge(db, args.before, source, apply=args.yes)
    print(
        f"{count} photo(s) supprimée(s)."
        if args.yes
        else f"{count} photo(s) à supprimer ; relancer avec --yes."
    )
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Photos du jeu d'étude du scan.")
    commands = parser.add_subparsers(dest="command", required=True)

    importer = commands.add_parser("import", help="Reprend les photos d'ocr-staging.")
    importer.add_argument("folder", type=Path)
    importer.add_argument(
        "--author", action="append", default=[], metavar="NOM=ADRESSE"
    )
    importer.set_defaults(func=cmd_import)

    purger = commands.add_parser("purge", help="Supprime les photos d'avant une date.")
    purger.add_argument("--before", type=date.fromisoformat, required=True)
    purger.add_argument("--source", choices=[item.value for item in StudyPhotoSource])
    purger.add_argument("--yes", action="store_true")
    purger.set_defaults(func=cmd_purge)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
