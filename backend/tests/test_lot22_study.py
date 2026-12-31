"""Lot 22 : jeu d'étude du scan (`/etude`), stockage, bancs et reprise."""

import base64
import json
import logging
from datetime import UTC, date, datetime
from uuid import uuid4

import pytest

from app.models import (
    Card,
    CardPrinting,
    CardSet,
    StudyPhoto,
    StudyPhotoSource,
    UserAccount,
)
from app.models.enums import CardCategory, UserRole
from app.services import study_storage
from app.services.jpeg import InvalidJpegError, strip_jpeg_metadata
from app.services.study_benches import BENCHES, BenchPhoto, find_bench
from scripts import study_photos
from tests.auth_helpers import authenticated_api, log_in, make_account

SCAN = b"\xff\xda\x00\x04\x01\x02" + b"\x12\xff\x00\x34\xff\xd0\x56"
FRAME = b"\xff\xc0\x00\x05\x08\x00\x01"
TABLE = b"\xff\xdb\x00\x04\x00\x01"


def segment(marker: int, payload: bytes) -> bytes:
    return bytes([0xFF, marker]) + (len(payload) + 2).to_bytes(2) + payload


def exif(orientation: int, order: str = "big") -> bytes:
    """EXIF avec une fausse position GPS à côté de l'orientation."""

    def number(value: int, size: int) -> bytes:
        return value.to_bytes(size, order)

    head = (b"MM" if order == "big" else b"II") + number(42, 2) + number(8, 4)
    gps = number(0x8825, 2) + number(4, 2) + number(1, 4) + b"GPS!"
    turn = number(0x0112, 2) + number(3, 2) + number(1, 4)
    turn += number(orientation, 2) + b"\0\0"
    return segment(0xE1, b"Exif\0\0" + head + number(2, 2) + gps + turn)


def jpeg(*extra: bytes, tail: bytes = b"") -> bytes:
    return b"".join([b"\xff\xd8", *extra, TABLE, FRAME, SCAN, b"\xff\xd9", tail])


# --------------------------------------------------------------------------
# Métadonnées
# --------------------------------------------------------------------------


def test_strip_keeps_a_clean_image_byte_for_byte():
    assert strip_jpeg_metadata(jpeg()) == jpeg()


@pytest.mark.parametrize("order", ["big", "little"])
def test_strip_removes_everything_but_the_orientation(order):
    dirty = jpeg(
        exif(6, order),
        segment(0xE1, b"http://ns.adobe.com/xap/1.0/\0SECRET"),
        segment(0xED, b"SECRET"),
        segment(0xFE, b"SECRET"),
        segment(0xE2, b"MPF\0SECRET"),
        tail=b"SECRET",
    )
    clean = strip_jpeg_metadata(dirty)
    assert b"SECRET" not in clean and b"GPS!" not in clean
    assert clean.count(b"Exif") == 1
    assert strip_jpeg_metadata(clean) == clean


def test_strip_keeps_colours_and_drops_the_thumbnail():
    jfif = b"JFIF\0\x01\x01\0\0\x01\0\x01"
    icc = segment(0xE2, b"ICC_PROFILE\0data")
    adobe = segment(0xEE, b"Adobe" + bytes(7))
    dirty = jpeg(segment(0xE0, jfif + b"\x02\x01THUMB!"), icc, adobe, exif(1))
    assert strip_jpeg_metadata(dirty) == jpeg(segment(0xE0, jfif + b"\0\0"), icc, adobe)


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"GIF89a",
        b"\xff\xd8",
        b"\xff\xd8\xff",
        b"\xff\xd8\x00\x00",
        b"\xff\xd8\xff\xd9",
        b"\xff\xd8\xff\xdb\xff\xff\x00",
        b"\xff\xd8\xff\xdb\x00\x01",
        b"\xff\xd8" + segment(0xE0, b"JFIF\0"),
        b"\xff\xd8" + TABLE + FRAME + SCAN,
        b"\xff\xd8" + TABLE + SCAN + b"\xff\xd9",
        jpeg()[:-2] + b"\xff",
    ],
)
def test_strip_refuses_a_malformed_file(data):
    with pytest.raises(InvalidJpegError):
        strip_jpeg_metadata(data)


@pytest.mark.parametrize(
    "tiff",
    [
        b"MM",
        b"XX\0\x2a\0\0\0\x08\0\x01",
        b"MM\0\x2b\0\0\0\x08\0\x01",
        b"MM\0\x2a\0\0\0\x08\0\x01\x01\x12",
        b"MM\0\x2a\xff\xff\xff\xff\0\x01",
        b"MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x09\0\0",
    ],
)
def test_strip_ignores_an_unreadable_exif(tiff):
    assert strip_jpeg_metadata(jpeg(segment(0xE1, b"Exif\0\0" + tiff))) == jpeg()


# --------------------------------------------------------------------------
# API
# --------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def photo_dir(tmp_path, monkeypatch):
    folder = tmp_path / "study"
    monkeypatch.setenv("STUDY_PHOTO_DIR", str(folder))
    return folder


@pytest.fixture
def cards(db):
    """Deux cartes : l'une dans deux extensions, l'autre dans une seule."""
    old = CardSet(abbrev="Jyhad", full_name="Jyhad", company="Wizards of the Coast")
    new = CardSet(abbrev="V5", full_name="V5", company="Paradox Interactive AB")
    govern = Card(
        vekn_id=100845, name="Govern the Unaligned", category=CardCategory.LIBRARY
    )
    deflection = Card(
        vekn_id=100518, name="Deflection", category=CardCategory.LIBRARY
    )
    db.add_all([old, new, govern, deflection])
    from app.models import Language

    db.add_all([Language(code=code, label=code) for code in ("EN", "FR", "ES", "XX")])
    db.flush()
    db.add_all(
        [
            CardPrinting(card_id=govern.id, card_set_id=old.id),
            CardPrinting(card_id=govern.id, card_set_id=new.id),
            CardPrinting(card_id=deflection.id, card_set_id=new.id),
        ]
    )
    db.commit()
    return {
        "govern": govern.id,
        "deflection": deflection.id,
        "old": old.id,
        "new": new.id,
    }


def encoded(data: bytes) -> str:
    return base64.b64encode(data).decode()


def contribution(cards, **changes) -> dict:
    return {
        "photo": encoded(jpeg(exif(6))),
        "card_id": cards["govern"],
        "card_set_id": cards["new"],
        "language_code": "FR",
        "outcome": "corrected",
        "reading": {
            "card_id": cards["deflection"],
            "card_set_id": cards["new"],
            "language_code": "EN",
        },
        "read_ms": 1200,
        "capture": "auto",
        "zoom": 2,
        "device": "Pixel 9",
        "browser": "Chrome 143",
        **changes,
    }


def study_payload(cards, **changes) -> dict:
    return {
        "photo": encoded(jpeg()),
        "card_id": cards["govern"],
        "card_set_id": cards["old"],
        "language_code": "EN",
        "conditions": ["glare"],
        "note": " sous pochette ",
        **changes,
    }


def give(api, payload, photo_id=None):
    return api.put(f"/etude/contributions/{photo_id or uuid4()}", json=payload)


def test_a_contribution_keeps_no_link_to_the_account(
    api, db, cards, photo_dir, caplog
):
    authenticated_api(api, db)
    photo_id = str(uuid4())
    with caplog.at_level(logging.INFO, logger="app"):
        response = give(api, contribution(cards), photo_id)
    assert response.status_code == 204, response.text

    row = db.get(StudyPhoto, photo_id)
    assert (row.user_id, row.source, row.beta) == (None, "user-submitted", True)
    assert row.created_at.time() == row.updated_at.time() == datetime.min.time()
    file = photo_dir / f"{photo_id}.jpg"
    assert file.stat().st_mtime % 86400 == 0
    assert b"GPS!" not in file.read_bytes()
    logged = [
        record.fields
        for record in caplog.records
        if "contributions" in str(getattr(record, "fields", {}).get("route"))
    ]
    assert logged and all("user_id" not in fields for fields in logged)


def test_a_contribution_with_contact_names_the_account_to_admins_only(
    api_client_factory, db, cards
):
    user_api, user = authenticated_api(api_client_factory(), db)
    assert give(user_api, contribution(cards, contact=True)).status_code == 204
    admin_api, _ = authenticated_api(
        api_client_factory(),
        db,
        email="admin@example.com",
        username="admin",
        role=UserRole.ADMIN,
    )
    [photo] = admin_api.get("/etude/photos").json()["items"]
    assert photo["person"] == {"username": user.username, "email": user.email}
    assert photo["reading"]["card_name"] == "Deflection"
    assert (photo["outcome"], photo["read_ms"], photo["zoom"]) == ("corrected", 1200, 2)
    assert user_api.get("/etude/photos").status_code == 403


def test_contact_goes_with_a_correction(api, db, cards):
    authenticated_api(api, db)
    refused = give(api, contribution(cards, contact=True, outcome="validated"))
    assert refused.status_code == 422


def test_an_unread_scan_is_accepted(api, db, cards):
    authenticated_api(api, db)
    assert give(api, contribution(cards, reading={})).status_code == 204


def test_replaying_a_contribution_changes_nothing(api, db, cards):
    authenticated_api(api, db)
    photo_id = uuid4()
    for _ in range(2):
        assert give(api, contribution(cards), photo_id).status_code == 204
    assert db.query(StudyPhoto).count() == 1
    other = contribution(cards, photo=encoded(jpeg()))
    assert give(api, other, photo_id).status_code == 409


@pytest.mark.parametrize(
    ("changes", "field"),
    [
        ({"photo": base64.b64encode(b"nope").decode()}, "photo"),
        ({"photo": "§"}, "photo"),
        ({"card_id": 999}, "card_id"),
        ({"card_set_id": 999}, "card_set_id"),
        ({"language_code": "ZZ"}, "language_code"),
        ({"reading": {"card_id": 999}}, "card_id"),
        ({"reading": {"card_set_id": 999}}, "card_set_id"),
        ({"reading": {"language_code": "ZZ"}}, "language_code"),
        ({"email": "a@example.com"}, "email"),
    ],
)
def test_a_bad_contribution_is_refused_and_writes_nothing(
    api, db, cards, photo_dir, changes, field
):
    authenticated_api(api, db)
    response = give(api, contribution(cards, **changes))
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"][-1] == field
    assert db.query(StudyPhoto).count() == 0
    assert not photo_dir.exists()


def test_storage_is_capped(api, db, cards, monkeypatch):
    authenticated_api(api, db)
    monkeypatch.setenv("STUDY_PHOTO_MAX_BYTES", "10")
    assert give(api, contribution(cards)).status_code == 507
    assert db.query(StudyPhoto).count() == 0


def test_contributions_are_rate_limited(api, db, cards, monkeypatch):
    authenticated_api(api, db)
    monkeypatch.setenv("SCAN_CONTRIBUTION_RATE_LIMIT", "1/hour")
    assert give(api, contribution(cards)).status_code == 204
    refused = give(api, contribution(cards))
    assert refused.status_code == 429
    assert "Retry-After" in refused.headers


def test_a_failed_insert_leaves_no_file(api, db, cards, photo_dir, monkeypatch):
    from sqlalchemy.orm import Session

    authenticated_api(api, db)

    def fail(self):
        raise RuntimeError("base fermée")

    monkeypatch.setattr(Session, "commit", fail)
    with pytest.raises(RuntimeError):
        give(api, contribution(cards))
    assert list(photo_dir.iterdir()) == []


def test_a_failed_write_leaves_no_temporary_file(photo_dir, monkeypatch):
    monkeypatch.setattr(study_storage.os, "replace", lambda *_: 1 / 0)
    with pytest.raises(ZeroDivisionError):
        study_storage.write_photo(str(uuid4()), b"x", datetime.now(UTC))
    assert list(photo_dir.iterdir()) == []


@pytest.fixture
def people(api_client_factory, db):
    """Un testeur, un autre testeur et un administrateur, connectés."""
    clients = {}
    for name, role in (
        ("alice", UserRole.TESTER),
        ("bruno", UserRole.TESTER),
        ("admin", UserRole.ADMIN),
    ):
        clients[name], _ = authenticated_api(
            api_client_factory(),
            db,
            email=f"{name}@example.com",
            username=name,
            role=role,
        )
    return clients


def test_a_tester_manages_their_photos_and_only_theirs(people, db, cards, photo_dir):
    alice, bruno, admin = people["alice"], people["bruno"], people["admin"]
    url = f"/etude/photos/{uuid4()}"
    created = alice.put(url, json=study_payload(cards))
    assert created.status_code == 200, created.text
    assert created.json()["note"] == "sous pochette"
    assert created.json()["reading"] is None
    assert alice.put(url, json=study_payload(cards)).json() == created.json()

    # Celle d'un autre est introuvable, dans tous les verbes.
    assert bruno.get("/etude/photos").json() == {"items": [], "total": 0}
    assert bruno.get(f"{url}/image").status_code == 404
    assert bruno.patch(url, json={"note": "x"}).status_code == 404
    assert bruno.delete(url).status_code == 404
    assert bruno.put(url, json=study_payload(cards)).status_code == 409

    changed = alice.patch(url, json={"card_set_id": None, "conditions": []})
    assert (changed.json()["card_set_id"], changed.json()["conditions"]) == (None, [])
    assert changed.json()["language_code"] == "EN"

    image = admin.get(f"{url}/image")
    assert image.content == jpeg()
    assert image.headers["content-type"] == "image/jpeg"
    assert image.headers["cache-control"] == "private, no-store"

    assert admin.delete(url).status_code == 204
    assert list(photo_dir.iterdir()) == []
    assert alice.get("/etude/photos").json()["total"] == 0


def test_a_new_card_must_match_the_kept_set(people, cards):
    alice = people["alice"]
    url = f"/etude/photos/{uuid4()}"
    alice.put(url, json=study_payload(cards))
    refused = alice.patch(url, json={"card_id": cards["deflection"]})
    assert refused.status_code == 422
    [photo] = alice.get("/etude/photos").json()["items"]
    assert photo["card_id"] == cards["govern"]


def test_a_missing_file_reads_as_a_missing_photo(people, cards, photo_dir):
    photo_id = uuid4()
    people["alice"].put(f"/etude/photos/{photo_id}", json=study_payload(cards))
    (photo_dir / f"{photo_id}.jpg").unlink()
    assert people["alice"].get(f"/etude/photos/{photo_id}/image").status_code == 404


def test_the_list_filters_and_pages(people, cards):
    alice, admin = people["alice"], people["admin"]
    for _ in range(3):
        alice.put(f"/etude/photos/{uuid4()}", json=study_payload(cards))
    give(alice, contribution(cards))
    assert alice.get("/etude/photos").json()["total"] == 3
    assert admin.get("/etude/photos").json()["total"] == 4
    page = admin.get("/etude/photos?source=study&limit=2&offset=2").json()
    assert (len(page["items"]), page["total"]) == (1, 3)


def test_benches_count_users_photos_everywhere_and_apart(people, cards):
    alice, admin = people["alice"], people["admin"]
    alice.put(f"/etude/photos/{uuid4()}", json=study_payload(cards))
    give(alice, contribution(cards))
    give(alice, contribution(cards, card_id=cards["deflection"], language_code="XX"))

    benches = {b["name"]: b for b in alice.get("/etude/bancs").json()}
    counts = {n: (b["count"], b["user_submitted"]) for n, b in benches.items()}
    assert counts == {
        "all": (3, 2),
        "users": (2, 2),
        "all-en": (1, 0),
        "all-fr": (1, 1),
        "all-es": (0, 0),
        "mixed": (3, 2),
        "set-extract": (2, 1),
        "old-prints": (1, 0),
        "hard": (1, 0),
    }

    assert alice.get("/etude/bancs/all/etiquettes").status_code == 403
    assert admin.get("/etude/bancs/nope/etiquettes").status_code == 404
    [label] = admin.get("/etude/bancs/hard/etiquettes").json()
    assert (label["vekn_id"], label["set_code"]) == (100845, "Jyhad")
    assert (label["language"], label["reading"]) == ("en", None)
    assert label["note"] == "[glare] sous pochette"
    users = admin.get("/etude/bancs/users/etiquettes").json()
    assert {photo["language"] for photo in users} == {"fr", None}
    assert users[0]["reading"] == {
        "vekn_id": 100518,
        "set_code": "V5",
        "language": "en",
    }
    assert not any("person" in photo for photo in users)


def test_the_mixed_bench_is_balanced():
    def photo(index: int, language: str | None) -> BenchPhoto:
        return BenchPhoto(
            id=str(index),
            source=StudyPhotoSource.STUDY,
            language_code=language,
            card_set_id=None,
            company=None,
            printing_count=1,
            has_conditions=False,
        )

    codes = ["EN", "EN", "EN", "FR", "FR", "ES", "ES", "XX", None]
    photos = [photo(i, code) for i, code in enumerate(codes)]
    chosen = find_bench("mixed").select(photos)
    assert [p.language_code for p in chosen] == ["EN", "EN", "FR", "FR", "ES", "ES"]
    assert len({bench.name for bench in BENCHES}) == len(BENCHES)


# --------------------------------------------------------------------------
# Reprise d'ocr-staging et purge
# --------------------------------------------------------------------------


def collected(folder, **changes) -> str:
    photo_id = str(uuid4())
    record = {
        "id": photo_id,
        "author": "collecteur",
        "capture": "auto",
        "zoom": 2,
        "cardId": 100845,
        "setCode": "Jyhad",
        "language": "en",
        "conditions": ["blur"],
        "note": "",
        "uploadedAt": "2026-12-30T10:00:00.000Z",
        "sha256": "x",
        "bytes": 1,
        **changes,
    }
    (folder / f"{photo_id}.json").write_text(json.dumps(record), encoding="utf-8")
    (folder / f"{photo_id}.jpg").write_bytes(jpeg())
    return photo_id


def test_import_links_authors_by_address_and_can_run_twice(db, cards, tmp_path):
    folder = tmp_path / "ocr-staging" / "photos"
    folder.mkdir(parents=True)
    owner = make_account(db, email="moi@example.com", username="moi")
    mine = collected(folder)
    by_address = collected(folder, author="Moi@example.com", setCode=None)
    orphan = collected(folder, author="bob", capture=None, zoom=None, language=None)
    unknown = collected(folder, cardId=1)
    promo = collected(folder, setCode="BC014db9b6", note="de nuit")
    authors = {"collecteur": "Moi@Example.com"}

    counts = study_photos.import_photos(db, folder.parent, authors)
    assert counts == {
        "importées": 4,
        "sans compte": 1,
        "extension inconnue": 1,
        "refusées": 1,
    }
    rows = {row.id: row for row in db.query(StudyPhoto)}
    assert rows[mine].user_id == rows[by_address].user_id == owner.id
    assert rows[orphan].user_id is None
    assert (rows[mine].source, rows[mine].language_code) == ("study", "EN")
    assert rows[mine].created_at == datetime(2026, 12, 30, 10)
    assert unknown not in rows
    assert rows[promo].card_set_id is None
    assert rows[promo].note == "Extension BC014db9b6. de nuit"

    again = study_photos.import_photos(db, folder, authors)
    assert again == {"déjà là": 4, "refusées": 1}


def test_purge_counts_first_then_deletes(db, cards, tmp_path, photo_dir):
    folder = tmp_path / "source"
    folder.mkdir()
    collected(folder)
    kept = collected(folder, uploadedAt="2027-02-01T00:00:00Z")
    study_photos.import_photos(db, folder, {})
    limit = date(2027, 1, 1)
    assert study_photos.purge(db, limit, None, apply=False) == 1
    assert db.query(StudyPhoto).count() == 2
    users = StudyPhotoSource.USER_SUBMITTED
    assert study_photos.purge(db, limit, users, apply=True) == 0
    assert study_photos.purge(db, limit, None, apply=True) == 1
    assert [path.name for path in photo_dir.iterdir()] == [f"{kept}.jpg"]


def test_the_command_line(db_engine, db, cards, tmp_path, monkeypatch, capsys):
    from sqlalchemy.orm import sessionmaker

    monkeypatch.setattr(study_photos, "SessionLocal", sessionmaker(db_engine))
    folder = tmp_path / "source"
    folder.mkdir()
    collected(folder)
    make_account(db, email="moi@example.com", username="moi")
    link = ["--author", "collecteur=moi@example.com"]
    assert study_photos.main(["import", str(folder), *link]) == 0
    assert "importées : 1" in capsys.readouterr().out
    assert study_photos.main(["import", str(tmp_path / "absent")]) == 1
    with pytest.raises(SystemExit):
        study_photos.main(["import", str(folder), "--author", "collecteur"])
    assert study_photos.main(["purge", "--before", "2027-01-01"]) == 0
    assert "--yes" in capsys.readouterr().out
    source = ["--source", "study", "--yes"]
    assert study_photos.main(["purge", "--before", "2027-01-01", *source]) == 0
    assert db.query(StudyPhoto).count() == 0


def test_roles_are_ordered():
    levels = [role.level for role in (UserRole.USER, UserRole.TESTER, UserRole.ADMIN)]
    assert levels == sorted(set(levels))


def test_a_tester_gets_no_admin_right(api, db):
    make_account(db, role=UserRole.TESTER)
    log_in(api, "joueur@example.com")
    assert db.query(UserAccount).one().role is UserRole.TESTER
    created = api.post("/langues", json={"code": "DE", "label": "Allemand"})
    assert created.status_code == 403
